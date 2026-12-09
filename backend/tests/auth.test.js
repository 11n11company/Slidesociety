import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

import app from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import {
  hashPassword,
  comparePassword,
  hashToken
} from '../src/utils/security.js';
import {
  registerCustomer,
  loginCustomer,
  verifyEmailAddress,
  requestPasswordReset,
  resetPasswordWithToken
} from '../src/services/auth.service.js';
import { stub, makeUsers, makeToken, requestJson } from './helpers/testUtils.js';

test('Auth: password hashing stores salted bcrypt hash and verifies securely', async () => {
  const plain = 'TrackDay#2026';
  const hashed = await hashPassword(plain);

  assert.notEqual(hashed, plain);
  assert.ok(hashed.startsWith('$2'));
  assert.equal(await comparePassword(plain, hashed), true);
  assert.equal(await comparePassword('WrongPass#1', hashed), false);
});

test('Auth: customer registration creates CUSTOMER user with hashed password', async (t) => {
  let savedData = null;

  stub(prisma.user, 'findUnique', async () => null, t);
  stub(prisma.user, 'create', async ({ data }) => {
    savedData = data;
    return {
      id: 'new-user-1',
      email: data.email,
      fullName: data.fullName,
      role: data.role,
      isVerified: data.isVerified,
      createdAt: new Date()
    };
  }, t);

  const res = await registerCustomer({
    fullName: 'Racer Alpha',
    email: 'Alpha@Example.com',
    password: 'Password123'
  });

  assert.equal(res.user.email, 'alpha@example.com');
  assert.equal(res.user.role, 'CUSTOMER');
  assert.notEqual(savedData.passwordHash, 'Password123');
  assert.ok(res.sessionToken);
});

test('Auth: duplicate email registration is rejected with 409', async (t) => {
  stub(prisma.user, 'findUnique', async () => ({ id: 'existing-1', email: 'dup@example.com' }), t);

  await assert.rejects(
    () => registerCustomer({
      fullName: 'Duplicate User',
      email: 'dup@example.com',
      password: 'Password123'
    }),
    (err) => err.statusCode === 409
  );
});

test('Auth: valid login succeeds and invalid password is rejected with 401', async (t) => {
  const passwordHash = await hashPassword('CorrectPass1');
  const fakeUser = {
    id: 'user-login-1',
    email: 'driver@example.com',
    fullName: 'Driver',
    passwordHash,
    role: 'CUSTOMER',
    isVerified: true,
    phone: null
  };

  stub(prisma.user, 'findUnique', async () => fakeUser, t);
  stub(prisma.user, 'update', async () => fakeUser, t);

  const ok = await loginCustomer({ email: 'driver@example.com', password: 'CorrectPass1' });
  assert.equal(ok.user.email, 'driver@example.com');
  assert.ok(ok.sessionToken);

  await assert.rejects(
    () => loginCustomer({ email: 'driver@example.com', password: 'WrongPassword!' }),
    (err) => err.statusCode === 401
  );
});

test('Auth: email verification activates user and clears verificationToken', async (t) => {
  const rawToken = 'raw-verify-token-123';
  let updatedFields = null;

  stub(prisma.user, 'findFirst', async ({ where }) => {
    if (where.verificationToken === rawToken) {
      return { id: 'u-ver-1', email: 'verify@example.com', isVerified: false };
    }
    return null;
  }, t);

  stub(prisma.user, 'update', async ({ data }) => {
    updatedFields = data;
    return { id: 'u-ver-1', email: 'verify@example.com', fullName: 'Verified', role: 'CUSTOMER', isVerified: true };
  }, t);

  const user = await verifyEmailAddress({ token: rawToken });
  assert.equal(user.isVerified, true);
  assert.equal(updatedFields.isVerified, true);
  assert.equal(updatedFields.verificationToken, null);
});

test('Auth: password reset does not enumerate unknown emails and resets with valid token', async (t) => {
  stub(prisma.user, 'findUnique', async () => null, t);
  const unknownRes = await requestPasswordReset({ email: 'nonexistent@example.com' });
  assert.ok(unknownRes.message.includes('If an account'));

  const rawReset = 'raw-reset-token-abc';
  let newHash = null;

  stub(prisma.user, 'findFirst', async ({ where }) => {
    if (where.resetPasswordToken === rawReset) {
      return { id: 'u-reset-1', email: 'reset@example.com' };
    }
    return null;
  }, t);

  stub(prisma.user, 'update', async ({ data }) => {
    newHash = data.passwordHash;
    return { id: 'u-reset-1' };
  }, t);

  const resetRes = await resetPasswordWithToken({
    token: rawReset,
    password: 'NewPassword9',
    confirmPassword: 'NewPassword9'
  });
  assert.ok(resetRes);
  assert.equal(await comparePassword('NewPassword9', newHash), true);
});

test('Auth HTTP: logout clears cookie, expired JWT is rejected, RBAC restricts admin routes', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());

  const { customer, admin } = makeUsers();

  // Unauthenticated /auth/me -> 401
  const unauthMe = await requestJson(server, 'GET', '/api/v1/auth/me');
  assert.equal(unauthMe.status, 401);

  // Expired JWT -> 401 SESSION_EXPIRED
  const expiredToken = jwt.sign(
    { id: customer.id, email: customer.email, role: 'CUSTOMER' },
    env.JWT_SECRET,
    { expiresIn: -10 }
  );
  const expRes = await requestJson(server, 'GET', '/api/v1/auth/me', {
    cookie: `slidescoiety_session=${expiredToken}`
  });
  assert.equal(expRes.status, 401);
  assert.equal(expRes.body.error.code, 'SESSION_EXPIRED');

  // Logout clears cookie
  const logoutRes = await requestJson(server, 'POST', '/api/v1/auth/logout');
  assert.equal(logoutRes.status, 200);
  const setCookie = (logoutRes.headers['set-cookie'] || []).join(';');
  assert.ok(setCookie.includes('slidescoiety_session='));

  // Customer vs Admin access control
  stub(prisma.user, 'findUnique', async ({ where }) => {
    if (where.id === customer.id) return customer;
    if (where.id === admin.id) return admin;
    return null;
  }, t);

  const customerToken = makeToken(customer);
  const adminToken = makeToken(admin);

  const custBlocked = await requestJson(server, 'GET', '/api/v1/admin/customers', {
    cookie: `slidescoiety_session=${customerToken}`
  });
  assert.equal(custBlocked.status, 403);

  stub(prisma.user, 'count', async () => 1, t);
  stub(prisma.user, 'findMany', async () => [{ ...customer, _count: { orders: 0 }, orders: [] }], t);

  const adminAllowed = await requestJson(server, 'GET', '/api/v1/admin/customers', {
    cookie: `slidescoiety_session=${adminToken}`
  });
  assert.equal(adminAllowed.status, 200);
});

test('Auth HTTP (Production mode): preserves 401/409 auth error messages and supports ADMIN $2b$12$ login', async (t) => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => {
    process.env.NODE_ENV = prevEnv;
  });

  const { default: http } = await import('node:http');
  const rawHash = await hashPassword('AdminProd#2026');
  const bcrypt2bHash = `$2b$${rawHash.slice(4)}`;

  const adminUser = {
    id: 'admin-prod-1',
    email: 'admin@slidescoiety.com',
    fullName: 'Slidescoiety Admin',
    passwordHash: bcrypt2bHash,
    role: 'ADMIN',
    isVerified: true,
    phone: null,
    createdAt: new Date()
  };

  stub(prisma.user, 'findUnique', async ({ where }) => {
    if (where?.email === adminUser.email) return adminUser;
    return null;
  }, t);
  stub(prisma.user, 'update', async () => adminUser, t);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  // 1. Invalid password in production mode -> 401 INVALID_CREDENTIALS with clear message (NOT 'Internal server error')
  const badLogin = await requestJson(server, 'POST', '/api/v1/auth/login', {
    headers: { Origin: 'http://localhost:5500' },
    body: { email: 'admin@slidescoiety.com', password: 'WrongPassword!' }
  });
  assert.equal(badLogin.status, 401);
  assert.equal(badLogin.body.success, false);
  assert.equal(badLogin.body.error.code, 'INVALID_CREDENTIALS');
  assert.equal(badLogin.body.error.message, 'Invalid email or password. Please verify your credentials.');

  // 2. Duplicate registration in production mode -> 409 EMAIL_ALREADY_EXISTS (NOT 'Internal server error')
  const dupReg = await requestJson(server, 'POST', '/api/v1/auth/register', {
    headers: { Origin: 'http://localhost:5500' },
    body: { fullName: 'Admin Dup', email: 'admin@slidescoiety.com', password: 'Password123' }
  });
  assert.equal(dupReg.status, 409);
  assert.equal(dupReg.body.error.code, 'EMAIL_ALREADY_EXISTS');
  assert.notEqual(dupReg.body.error.message, 'Internal server error');

  // 3. Valid ADMIN login with $2b$12$ hash -> 200 and session cookie
  const okAdmin = await requestJson(server, 'POST', '/api/v1/auth/login', {
    headers: { Origin: 'http://localhost:5500' },
    body: { email: 'admin@slidescoiety.com', password: 'AdminProd#2026' }
  });
  assert.equal(okAdmin.status, 200);
  assert.equal(okAdmin.body.success, true);
  assert.equal(okAdmin.body.data.user.role, 'ADMIN');
  const setCookie = (okAdmin.headers['set-cookie'] || []).join(';');
  assert.ok(setCookie.includes('slidescoiety_session='));
});
