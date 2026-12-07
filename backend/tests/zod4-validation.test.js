import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { z } from 'zod';

import {
  createShipmentSchema,
  updateShipmentSchema,
  updateShipmentStatusSchema
} from '../src/services/shipping.service.js';
import { createProductSchema } from '../src/services/adminProduct.service.js';
import { registerSchema } from '../src/services/auth.service.js';
import { createOrderSchema } from '../src/services/order.service.js';
import { validateRequest } from '../src/middleware/validate.js';
import { prisma } from '../src/config/db.js';
import app from '../src/app.js';
import { makeToken, makeUsers, requestJson, stub } from './helpers/testUtils.js';

test('Zod 4 Shipping schemas: required, invalid date, protocol, and enum error messages preserved', () => {
  // Missing required courierName / trackingNumber
  const missingRes = createShipmentSchema.safeParse({});
  assert.equal(missingRes.success, false);
  const messages = missingRes.error.issues.map((i) => i.message);
  assert.ok(messages.includes('Courier name is required'), `Got: ${messages}`);
  assert.ok(messages.includes('Tracking number is required'), `Got: ${messages}`);

  // Invalid estimatedDeliveryAt date string via z.preprocess -> z.date
  const badDateRes = createShipmentSchema.safeParse({
    courierName: 'BlueDart',
    trackingNumber: 'BD123456',
    estimatedDeliveryAt: 'not-a-valid-date'
  });
  assert.equal(badDateRes.success, false);
  assert.equal(badDateRes.error.issues[0]?.message, 'Invalid estimated delivery date');

  // Valid shipment with ISO date string & empty trackingUrl
  const validRes = createShipmentSchema.safeParse({
    courierName: '  BlueDart  ',
    trackingNumber: '  BD123456  ',
    trackingUrl: '',
    estimatedDeliveryAt: '2026-12-15T10:00:00Z'
  });
  assert.equal(validRes.success, true);
  assert.equal(validRes.data.courierName, 'BlueDart');
  assert.equal(validRes.data.trackingNumber, 'BD123456');
  assert.ok(validRes.data.estimatedDeliveryAt instanceof Date);

  // updateShipmentSchema invalid trackingUrl protocol
  const badUrlRes = updateShipmentSchema.safeParse({
    trackingUrl: 'ftp://example.com/track'
  });
  assert.equal(badUrlRes.success, false);
  assert.equal(badUrlRes.error.issues[0]?.message, 'Tracking URL must use HTTP or HTTPS protocol');

  // updateShipmentStatusSchema invalid enum value
  const badStatusRes = updateShipmentStatusSchema.safeParse({
    status: 'LOST_IN_SPACE'
  });
  assert.equal(badStatusRes.success, false);
  assert.equal(badStatusRes.error.issues[0]?.message, 'Invalid shipment status value');
});

test('Zod 4 Auth, Product & Order schemas: trimming, coercion, nested errors, and transforms preserved', () => {
  // Customer registration: trims & lowercases email, enforces password match
  const regValid = registerSchema.safeParse({
    fullName: '  Test Driver  ',
    email: '  Driver@Example.COM ',
    password: 'password123',
    confirmPassword: 'password123'
  });
  assert.equal(regValid.success, true);
  assert.equal(regValid.data.fullName, 'Test Driver');
  assert.equal(regValid.data.email, 'driver@example.com');

  const regMismatch = registerSchema.safeParse({
    fullName: 'Test Driver',
    email: 'driver@example.com',
    password: 'password123',
    confirmPassword: 'differentpassword'
  });
  assert.equal(regMismatch.success, false);
  assert.equal(regMismatch.error.issues[0]?.path.join('.'), 'confirmPassword');

  // Product validation: valid + invalid negative stock
  const prodValid = createProductSchema.safeParse({
    id: 'test-wheel-v4',
    title: '  Test Wheel V4  ',
    category: 'Wheelbase',
    price: 45000
  });
  assert.equal(prodValid.success, true);
  assert.equal(prodValid.data.name, 'Test Wheel V4');
  assert.equal(prodValid.data.priceInr, 45000);

  const prodInvalid = createProductSchema.safeParse({
    id: 'BAD_ID!',
    name: 'Test',
    category: 'Wheelbase',
    priceInr: -100,
    stockQuantity: -5
  });
  assert.equal(prodInvalid.success, false);
  assert.ok(prodInvalid.error.issues.length >= 2);

  // Order nested validation: missing nested shippingAddress fields & alias normalization
  const orderMissingAddr = createOrderSchema.safeParse({
    items: [{ productId: 'p-1', quantity: 1 }]
  });
  assert.equal(orderMissingAddr.success, false);
  assert.equal(orderMissingAddr.error.issues[0]?.path.join('.'), 'shippingAddress');

  const orderNestedBad = createOrderSchema.safeParse({
    shippingAddress: {
      fullName: 'A',
      phoneNumber: '123',
      address: 'X',
      city: 'B',
      state: 'C',
      pincode: '1'
    }
  });
  assert.equal(orderNestedBad.success, false);
  assert.ok(orderNestedBad.error.issues.some((i) => i.path[0] === 'shippingAddress'));
});

test('Zod 4 Middleware & Controllers: validateRequest and HTTP controllers return 400 with details from err.issues', async (t) => {
  // 1. Test validateRequest middleware directly
  const miniApp = express();
  miniApp.use(express.json());
  miniApp.post(
    '/test-validate',
    validateRequest({
      body: z.object({
        name: z.string().trim().min(3, 'Name too short'),
        nested: z.object({ count: z.number().int().min(1) })
      })
    }),
    (req, res) => res.json({ ok: true, body: req.body })
  );

  const miniServer = http.createServer(miniApp);
  await new Promise((resolve) => miniServer.listen(0, '127.0.0.1', resolve));
  t.after(() => miniServer.close());

  const badMw = await requestJson(miniServer, 'POST', '/test-validate', {
    body: { name: 'ab', nested: { count: 0 } }
  });
  assert.equal(badMw.status, 400);
  assert.equal(badMw.body.success, false);
  assert.ok(Array.isArray(badMw.body.errors));
  assert.equal(badMw.body.errors[0].field, 'name');
  assert.equal(badMw.body.errors[1].field, 'nested.count');

  // 2. Test real Express controller ZodError -> 400 VALIDATION_ERROR response shape
  const users = makeUsers();
  stub(prisma.user, 'findUnique', async ({ where }) => (where?.id === users.admin.id ? users.admin : null), t);
  const adminToken = makeToken(users.admin);
  const adminCookie = `slidescoiety_session=${adminToken}`;
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  // Auth register validation error
  const badAuth = await requestJson(server, 'POST', '/api/v1/auth/register', {
    body: { fullName: 'A', email: 'not-an-email', password: '123' }
  });
  assert.equal(badAuth.status, 400);
  assert.equal(badAuth.body.error.code, 'VALIDATION_ERROR');
  assert.ok(Array.isArray(badAuth.body.error.details) && badAuth.body.error.details.length >= 1);

  // Admin product creation validation error
  const badAdminProd = await requestJson(server, 'POST', '/api/v1/admin/products', {
    cookie: adminCookie,
    headers: { Origin: 'http://localhost:5500' },
    body: { id: 'BAD ID', category: 'Wheelbase', priceInr: -10 }
  });
  assert.equal(badAdminProd.status, 400);
  assert.equal(badAdminProd.body.error.code, 'VALIDATION_ERROR');
  assert.ok(Array.isArray(badAdminProd.body.error.details) && badAdminProd.body.error.details.length >= 1);

  // Admin shipment creation validation error
  const badShipment = await requestJson(server, 'POST', '/api/v1/admin/orders/ord-1/shipment', {
    cookie: adminCookie,
    headers: { Origin: 'http://localhost:5500' },
    body: {}
  });
  assert.equal(badShipment.status, 400);
  assert.equal(badShipment.body.error.code, 'VALIDATION_ERROR');
  assert.equal(badShipment.body.error.message, 'Courier name is required');
  assert.ok(Array.isArray(badShipment.body.error.details));
});
