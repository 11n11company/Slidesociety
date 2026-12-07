import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';

import app from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { validateEnv } from '../src/config/env.js';
import { generateSessionToken } from '../src/utils/security.js';
import {
  createCustomerOrder,
  updateOrderFareAndItems
} from '../src/services/order.service.js';

function stub(target, key, impl, t) {
  const original = target[key];
  target[key] = impl;
  t.after(() => {
    target[key] = original;
  });
}

function requestJson(server, method, path, { body, cookie, headers: extraHeaders } = {}) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json', ...(extraHeaders || {}) };
    if (cookie) headers.Cookie = cookie;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path,
        method,
        headers
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ============================================================================
// 1. PRODUCTION SECRET VALIDATION TESTS
// ============================================================================
test('validateEnv: fails in production when JWT_SECRET is missing', () => {
  const prev = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    process.env.COOKIE_SECRET = 'a_very_secure_random_cookie_secret_32chars_min';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
    assert.throws(() => validateEnv(), /JWT_SECRET/);
  } finally {
    process.env = prev;
  }
});

test('validateEnv: fails in production when COOKIE_SECRET is missing', () => {
  const prev = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'a_very_secure_random_jwt_secret_32chars_min';
    delete process.env.COOKIE_SECRET;
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
    assert.throws(() => validateEnv(), /COOKIE_SECRET/);
  } finally {
    process.env = prev;
  }
});

test('validateEnv: rejects weak or dev placeholder secrets in production', () => {
  const prev = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'dev_insecure_jwt_secret_must_change_in_production';
    process.env.COOKIE_SECRET = 'short';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
    assert.throws(() => validateEnv(), /JWT_SECRET[\s\S]*COOKIE_SECRET/);
  } finally {
    process.env = prev;
  }
});

test('validateEnv: passes in development without production secrets', () => {
  const prev = { ...process.env };
  try {
    process.env.NODE_ENV = 'development';
    delete process.env.JWT_SECRET;
    delete process.env.COOKIE_SECRET;
    assert.doesNotThrow(() => validateEnv());
  } finally {
    process.env = prev;
  }
});

test('validateEnv: passes in production when valid secrets and DATABASE_URL are set', () => {
  const prev = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'prod_9f8e7d6c5b4a32109f8e7d6c5b4a3210';
    process.env.COOKIE_SECRET = 'prod_1a2b3c4d5e6f78901a2b3c4d5e6f7890';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
    delete process.env.REQUIRE_PAYMENT_GATEWAY;
    assert.doesNotThrow(() => validateEnv());
  } finally {
    process.env = prev;
  }
});

// ============================================================================
// 2. ORDER CALCULATION TESTS (NO GST, SHIPPING THRESHOLD, ADMIN EDITS)
// ============================================================================
test('createCustomerOrder: below ₹50,000 adds ₹1,500 shipping and 0 GST', async (t) => {
  let capturedOrderData = null;

  stub(prisma.cart, 'findFirst', async () => null, t);
  stub(prisma.address, 'create', async ({ data }) => ({ id: 'addr-1', ...data }), t);
  stub(prisma.product, 'findUnique', async () => ({
    id: 'prod-1',
    name: 'Test Pedals',
    category: 'Pedals',
    imageUrl: '/pedals.jpg',
    priceInr: 20000,
    isAvailable: true,
    stockQuantity: 10
  }), t);

  stub(prisma, '$transaction', async (fn) => {
    const fakeTx = {
      $queryRaw: async () => [{ id: 'prod-1', name: 'Test Pedals', isAvailable: true, stockQuantity: 10, reservedQuantity: 0, num: '9999' }],
      product: { update: async () => ({}) },
      stockReservation: { create: async () => ({}) },
      orderStatusHistory: { create: async () => ({}) },
      cart: { findFirst: async () => null },
      order: {
        create: async ({ data }) => {
          capturedOrderData = data;
          return { id: 'ord-1', ...data, items: [], statusHistory: [], shippingAddress: null };
        }
      }
    };
    return fn(fakeTx);
  }, t);

  const result = await createCustomerOrder('user-1', {
    items: [{ productId: 'prod-1', quantity: 1 }],
    shippingAddress: {
      recipientName: 'Test Driver',
      phone: '9876543210',
      streetLine1: '123 Track Rd',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560001'
    }
  });

  assert.equal(capturedOrderData.subtotal, 20000);
  assert.equal(capturedOrderData.shippingAmount, 1500);
  assert.equal(capturedOrderData.taxAmount, 0);
  assert.equal(capturedOrderData.totalAmount, 21500);
  assert.equal(result.order.totalAmount, 21500);
});

test('createCustomerOrder: >= ₹50,000 gets free shipping and 0 GST', async (t) => {
  let capturedOrderData = null;

  stub(prisma.cart, 'findFirst', async () => null, t);
  stub(prisma.address, 'create', async ({ data }) => ({ id: 'addr-2', ...data }), t);
  stub(prisma.product, 'findUnique', async () => ({
    id: 'prod-2',
    name: 'Direct Drive Base',
    category: 'Wheelbase',
    imageUrl: '/base.jpg',
    priceInr: 55000,
    isAvailable: true,
    stockQuantity: 5
  }), t);

  stub(prisma, '$transaction', async (fn) => {
    const fakeTx = {
      $queryRaw: async () => [{ id: 'prod-2', name: 'Direct Drive Base', isAvailable: true, stockQuantity: 5, reservedQuantity: 0, num: '9998' }],
      product: { update: async () => ({}) },
      stockReservation: { create: async () => ({}) },
      orderStatusHistory: { create: async () => ({}) },
      cart: { findFirst: async () => null },
      order: {
        create: async ({ data }) => {
          capturedOrderData = data;
          return { id: 'ord-2', ...data, items: [], statusHistory: [], shippingAddress: null };
        }
      }
    };
    return fn(fakeTx);
  }, t);

  await createCustomerOrder('user-1', {
    items: [{ productId: 'prod-2', quantity: 1 }],
    shippingAddress: {
      recipientName: 'Test Driver',
      phone: '9876543210',
      streetLine1: '123 Track Rd',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560001'
    }
  });

  assert.equal(capturedOrderData.subtotal, 55000);
  assert.equal(capturedOrderData.shippingAmount, 0);
  assert.equal(capturedOrderData.taxAmount, 0);
  assert.equal(capturedOrderData.totalAmount, 55000);
});

test('updateOrderFareAndItems: sets taxAmount=0 and totalAmount = subtotal + shipping - discount', async (t) => {
  let updatedData = null;

  stub(prisma.order, 'findUnique', async () => ({
    id: 'ord-edit-1',
    orderNumber: 'SLIDE-TEST-1',
    status: 'PENDING',
    shippingAmount: 1500,
    discountAmount: 0,
    items: [],
    shippingAddress: null,
    payments: [],
    invoice: null
  }), t);

  stub(prisma.product, 'findMany', async () => [
    { id: 'prod-1', name: 'Test Pedals', category: 'Pedals', imageUrl: '/p.jpg', priceInr: 30000 }
  ], t);

  stub(prisma, '$transaction', async (fn) => {
    const fakeTx = {
      orderItem: { deleteMany: async () => ({}), createMany: async () => ({}) },
      order: {
        update: async ({ data }) => {
          updatedData = data;
          return data;
        }
      },
      orderStatusHistory: { create: async () => ({}) }
    };
    return fn(fakeTx);
  }, t);

  await updateOrderFareAndItems('ord-edit-1', {
    items: [{ productId: 'prod-1', quantity: 1, unitPrice: 30000 }],
    shippingAmount: 1500,
    discountAmount: 500,
    adminUserId: 'admin-1'
  });

  assert.equal(updatedData.subtotal, 30000);
  assert.equal(updatedData.taxAmount, 0);
  assert.equal(updatedData.shippingAmount, 1500);
  assert.equal(updatedData.discountAmount, 500);
  assert.equal(updatedData.totalAmount, 31000);
});

test('updateOrderFareAndItems: rejects negative shipping, negative discount, and negative unitPrice', async (t) => {
  stub(prisma.order, 'findUnique', async () => ({
    id: 'ord-edit-2',
    orderNumber: 'SLIDE-TEST-2',
    status: 'PENDING',
    shippingAmount: 0,
    discountAmount: 0,
    items: [],
    shippingAddress: null,
    payments: [],
    invoice: null
  }), t);

  stub(prisma.product, 'findMany', async () => [
    { id: 'prod-1', name: 'Test Pedals', category: 'Pedals', imageUrl: '/p.jpg', priceInr: 10000 }
  ], t);

  await assert.rejects(
    () => updateOrderFareAndItems('ord-edit-2', {
      items: [{ productId: 'prod-1', quantity: 1, unitPrice: -100 }],
      adminUserId: 'admin-1'
    }),
    (err) => err.statusCode === 400 && err.code === 'INVALID_MONETARY_INPUT'
  );

  await assert.rejects(
    () => updateOrderFareAndItems('ord-edit-2', {
      items: [{ productId: 'prod-1', quantity: 1, unitPrice: 10000 }],
      shippingAmount: -50,
      adminUserId: 'admin-1'
    }),
    (err) => err.statusCode === 400 && err.code === 'INVALID_MONETARY_INPUT'
  );

  await assert.rejects(
    () => updateOrderFareAndItems('ord-edit-2', {
      items: [{ productId: 'prod-1', quantity: 1, unitPrice: 10000 }],
      discountAmount: 'not-a-number',
      adminUserId: 'admin-1'
    }),
    (err) => err.statusCode === 400 && err.code === 'INVALID_MONETARY_INPUT'
  );
});

// ============================================================================
// 3. AUTHENTICATION & ORDER OWNERSHIP SECURITY TESTS (HTTP / EXPRESS)
// ============================================================================
test('Order & Admin HTTP security enforcement', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());

  const customerUser = {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'driver@slidescoiety.com',
    fullName: 'Driver One',
    role: 'CUSTOMER',
    isVerified: true,
    phone: '9876543210',
    createdAt: new Date(),
    updatedAt: new Date()
  };

  const adminUser = {
    ...customerUser,
    id: '22222222-2222-2222-2222-222222222222',
    email: 'admin@slidescoiety.com',
    role: 'ADMIN'
  };

  const customerToken = generateSessionToken({ id: customerUser.id, email: customerUser.email, role: 'CUSTOMER' });
  const adminToken = generateSessionToken({ id: adminUser.id, email: adminUser.email, role: 'ADMIN' });

  // 1. Unauthenticated order creation is rejected (401)
  const unauthRes = await requestJson(server, 'POST', '/api/v1/orders', {
    body: {
      customerEmail: 'victim@slidescoiety.com',
      items: [{ productId: 'prod-1', quantity: 1 }],
      shippingAddress: {
        recipientName: 'Attacker',
        phone: '9999999999',
        streetLine1: '1 Evil Way',
        city: 'City',
        state: 'ST',
        postalCode: '123456'
      }
    }
  });
  assert.equal(unauthRes.status, 401);

  // Stub user lookup for authenticated requests
  stub(prisma.user, 'findUnique', async ({ where }) => {
    if (where.id === customerUser.id) return customerUser;
    if (where.id === adminUser.id) return adminUser;
    return null;
  }, t);

  // 2. Customer cannot spoof another customer's email (403)
  const spoofEmailRes = await requestJson(server, 'POST', '/api/v1/orders', {
    cookie: `slidescoiety_session=${customerToken}`,
    headers: { Origin: 'http://localhost:5500' },
    body: {
      customerEmail: 'other@slidescoiety.com',
      items: [{ productId: 'prod-1', quantity: 1 }],
      shippingAddress: {
        recipientName: 'Driver One',
        phone: '9876543210',
        streetLine1: '123 Track Rd',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001'
      }
    }
  });
  assert.equal(spoofEmailRes.status, 403);
  assert.equal(spoofEmailRes.body.error.code, 'FORBIDDEN_EMAIL_MISMATCH');

  // 3. Request-body userId/customerId cannot override session identity (403)
  const spoofIdRes = await requestJson(server, 'POST', '/api/v1/orders', {
    cookie: `slidescoiety_session=${customerToken}`,
    headers: { Origin: 'http://localhost:5500' },
    body: {
      userId: adminUser.id,
      customerEmail: customerUser.email,
      items: [{ productId: 'prod-1', quantity: 1 }],
      shippingAddress: {
        recipientName: 'Driver One',
        phone: '9876543210',
        streetLine1: '123 Track Rd',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001'
      }
    }
  });
  assert.equal(spoofIdRes.status, 403);
  assert.equal(spoofIdRes.body.error.code, 'FORBIDDEN_USER_OVERRIDE');

  // 4. Customer cannot access Admin Overview (403)
  const custAdminRes = await requestJson(server, 'GET', '/api/v1/admin/overview', {
    cookie: `slidescoiety_session=${customerToken}`
  });
  assert.equal(custAdminRes.status, 403);

  // 5. Authorized Admin can access Admin Overview (200)
  stub(prisma.order, 'aggregate', async () => ({ _sum: { totalAmount: 0 } }), t);
  stub(prisma.order, 'count', async () => 0, t);
  stub(prisma.user, 'count', async () => 0, t);
  stub(prisma.product, 'count', async () => 0, t);
  stub(prisma.order, 'findMany', async () => [], t);

  const adminRes = await requestJson(server, 'GET', '/api/v1/admin/overview', {
    cookie: `slidescoiety_session=${adminToken}`
  });
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.body.success, true);

  // 6. Authenticated customer can create an order using their own session
  stub(prisma.cart, 'findFirst', async () => null, t);
  stub(prisma.address, 'create', async ({ data }) => ({ id: 'addr-3', ...data }), t);
  stub(prisma.product, 'findUnique', async () => ({
    id: 'prod-1', name: 'Pedals', category: 'Pedals', imageUrl: '/p.jpg', priceInr: 25000, isAvailable: true, stockQuantity: 10
  }), t);
  stub(prisma, '$transaction', async (fn) => {
    const fakeTx = {
      $queryRaw: async () => [{ id: 'prod-1', name: 'Pedals', isAvailable: true, stockQuantity: 10, reservedQuantity: 0, num: '1002' }],
      product: { update: async () => ({}) },
      stockReservation: { create: async () => ({}) },
      orderStatusHistory: { create: async () => ({}) },
      cart: { findFirst: async () => null },
      order: {
        create: async ({ data }) => ({ id: 'ord-auth-1', ...data, items: [], statusHistory: [], shippingAddress: null })
      }
    };
    return fn(fakeTx);
  }, t);

  const authOrderRes = await requestJson(server, 'POST', '/api/v1/orders', {
    cookie: `slidescoiety_session=${customerToken}`,
    headers: { Origin: 'http://localhost:5500' },
    body: {
      customerEmail: customerUser.email,
      items: [{ productId: 'prod-1', quantity: 1 }],
      shippingAddress: {
        recipientName: 'Driver One',
        phone: '9876543210',
        streetLine1: '123 Track Rd',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001'
      }
    }
  });
  assert.equal(authOrderRes.status, 201);
  assert.equal(authOrderRes.body.data.order.userId, customerUser.id);
  assert.equal(authOrderRes.body.data.order.taxAmount, 0);
  assert.equal(authOrderRes.body.data.order.totalAmount, 26500);
});
