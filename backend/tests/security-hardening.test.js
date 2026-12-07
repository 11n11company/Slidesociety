import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { isOriginAllowed } from '../src/middleware/csrf.middleware.js';
import { storageService } from '../src/services/storage.service.js';
import { makeUsers, makeToken, requestJson, stub } from './helpers/testUtils.js';

test('CSRF Protection: blocks cross-origin and missing-origin cookie mutations; allows valid origin and Bearer requests', async (t) => {
  const users = makeUsers();
  stub(prisma.user, 'findUnique', async ({ where }) => {
    if (where?.id === users.customer.id) return users.customer;
    if (where?.id === users.admin.id) return users.admin;
    return null;
  }, t);

  const custToken = makeToken(users.customer);
  const adminToken = makeToken(users.admin);
  const custCookie = `slidescoiety_session=${custToken}`;
  const adminCookie = `slidescoiety_session=${adminToken}`;

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  // 1. Cross-origin POST with session cookie -> 403 blocked
  const evilOriginRes = await requestJson(server, 'POST', '/api/v1/orders', {
    cookie: custCookie,
    headers: { Origin: 'https://evil-attacker.example.com' },
    body: {}
  });
  assert.equal(evilOriginRes.status, 403);

  // 2. Cross-origin Referer without Origin -> 403 CSRF_ORIGIN_REJECTED
  const evilRefererRes = await requestJson(server, 'POST', '/api/v1/orders', {
    cookie: custCookie,
    headers: { Referer: 'https://evil-attacker.example.com/csrf.html' },
    body: {}
  });
  assert.equal(evilRefererRes.status, 403);
  assert.equal(evilRefererRes.body.error.code, 'CSRF_ORIGIN_REJECTED');

  // 3. Cookie present on admin PATCH with missing Origin & Referer -> 403 CSRF_ORIGIN_REJECTED
  const missingOriginAdmin = await requestJson(server, 'PATCH', '/api/v1/admin/orders/ord-1/status', {
    cookie: adminCookie,
    body: { status: 'CONFIRMED' }
  });
  assert.equal(missingOriginAdmin.status, 403);
  assert.equal(missingOriginAdmin.body.error.code, 'CSRF_ORIGIN_REJECTED');

  // 4. Legitimate Origin header with cookie passes CSRF (reaches Zod validation 400, not 403)
  const validOriginRes = await requestJson(server, 'POST', '/api/v1/orders', {
    cookie: custCookie,
    headers: { Origin: 'http://localhost:5500' },
    body: {}
  });
  assert.equal(validOriginRes.status, 400);
  assert.equal(validOriginRes.body.error.code, 'VALIDATION_ERROR');

  // 5. Legitimate Referer header (no Origin) with cookie passes CSRF
  const validRefererRes = await requestJson(server, 'POST', '/api/v1/orders', {
    cookie: custCookie,
    headers: { Referer: 'http://localhost:5500/cart' },
    body: {}
  });
  assert.equal(validRefererRes.status, 400);
  assert.equal(validRefererRes.body.error.code, 'VALIDATION_ERROR');

  // 6. Safe GET with cookie and no Origin passes CSRF
  const safeGetRes = await requestJson(server, 'GET', '/api/v1/auth/me', {
    cookie: custCookie
  });
  assert.equal(safeGetRes.status, 200);

  // 7. Bearer-authenticated POST without cookie or Origin passes CSRF
  const bearerRes = await requestJson(server, 'POST', '/api/v1/orders', {
    headers: { Authorization: `Bearer ${custToken}` },
    body: {}
  });
  assert.equal(bearerRes.status, 400);
  assert.equal(bearerRes.body.error.code, 'VALIDATION_ERROR');
});

test('Production CORS / Origin Policy: rejects arbitrary PaaS wildcards in production', () => {
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.equal(isOriginAllowed('https://attacker-clone.vercel.app'), false);
    assert.equal(isOriginAllowed('https://attacker-clone.onrender.com'), false);
    assert.equal(isOriginAllowed('https://attacker-clone.trycloudflare.com'), false);
    assert.equal(isOriginAllowed('http://localhost:5500'), true);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('Invoice Storage Security: blocks path traversal, rejects non-PDFs, and returns 404 for missing files', async () => {
  assert.throws(() => storageService.getInvoicePDFStream('../../.env'));
  assert.throws(() => storageService.getInvoicePDFStream('not-a-pdf.txt'));
  assert.equal(storageService.invoicePDFExists('nonexistent-invoice-999.pdf'), false);
  await assert.rejects(
    () => storageService.getInvoicePDFBuffer('nonexistent-invoice-999.pdf'),
    (err) => err.statusCode === 404 && err.code === 'INVOICE_FILE_NOT_FOUND'
  );
});
