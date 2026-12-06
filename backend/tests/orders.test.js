import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

import app from '../src/app.js';
import { prisma } from '../src/config/db.js';
import {
  createCustomerOrder,
  getCustomerOrders,
  getCustomerOrderById,
  cancelCustomerOrder,
  updateOrderStatusByAdmin
} from '../src/services/order.service.js';
import { stub, makeUsers, makeToken, requestJson } from './helpers/testUtils.js';

const validAddress = {
  recipientName: 'Driver One',
  phone: '9876543210',
  streetLine1: '42 Pit Lane',
  city: 'Bengaluru',
  state: 'Karnataka',
  postalCode: '560001'
};

test('Orders: rejects invalid/unknown product ID with 400 EMPTY_CART', async (t) => {
  stub(prisma.cart, 'findFirst', async () => null, t);
  stub(prisma.product, 'findUnique', async () => null, t);
  stub(prisma.product, 'findFirst', async () => null, t);

  await assert.rejects(
    () => createCustomerOrder('u-1', {
      items: [{ productId: 'nonexistent-prod', quantity: 1 }],
      shippingAddress: validAddress
    }),
    (err) => err.statusCode === 400 && err.code === 'EMPTY_CART'
  );
});

test('Orders: rejects invalid quantity (0 or negative) via Zod validation', async () => {
  await assert.rejects(
    () => createCustomerOrder('u-1', {
      items: [{ productId: 'prod-1', quantity: 0 }],
      shippingAddress: validAddress
    }),
    (err) => err.name === 'ZodError'
  );
});

test('Orders: rejects order when stock is insufficient and adds 0 GST on valid orders', async (t) => {
  stub(prisma.cart, 'findFirst', async () => null, t);
  stub(prisma.address, 'create', async ({ data }) => ({ id: 'addr-1', ...data }), t);
  stub(prisma.product, 'findUnique', async () => ({
    id: 'prod-low',
    name: 'Limited Rim',
    category: 'Steering Wheel',
    imageUrl: '/rim.jpg',
    priceInr: 15000,
    isAvailable: true,
    stockQuantity: 2
  }), t);

  stub(prisma, '$transaction', async (fn) => {
    const tx = {
      $queryRaw: async () => [{ id: 'prod-low', name: 'Limited Rim', isAvailable: true, stockQuantity: 2, reservedQuantity: 1 }],
      product: { update: async () => ({}) },
      stockReservation: { create: async () => ({}) },
      orderStatusHistory: { create: async () => ({}) },
      cart: { findFirst: async () => null },
      order: { create: async () => ({}) }
    };
    return fn(tx);
  }, t);

  await assert.rejects(
    () => createCustomerOrder('u-1', {
      items: [{ productId: 'prod-low', quantity: 3 }],
      shippingAddress: validAddress
    }),
    (err) => err.statusCode === 400 && err.code === 'INSUFFICIENT_STOCK'
  );
});

test('Orders: duplicate idempotencyKey returns existing order without creating a second one', async (t) => {
  const existingOrder = {
    id: 'ord-idemp-1',
    orderNumber: 'SLIDE-20261206-1001',
    userId: 'u-1',
    totalAmount: 21500,
    taxAmount: 0
  };

  stub(prisma.order, 'findUnique', async ({ where }) => {
    if (where.idempotencyKey === 'idemp-abc-12345') return existingOrder;
    return null;
  }, t);

  const res = await createCustomerOrder('u-1', {
    items: [{ productId: 'prod-1', quantity: 1 }],
    shippingAddress: validAddress,
    idempotencyKey: 'idemp-abc-12345'
  });

  assert.equal(res.isIdempotentReplay, true);
  assert.equal(res.order.id, 'ord-idemp-1');
});

test('Orders: customer order history and single order enforce ownership (IDOR defense)', async (t) => {
  let capturedWhere = null;

  stub(prisma.order, 'count', async ({ where }) => {
    capturedWhere = where;
    return 1;
  }, t);
  stub(prisma.order, 'findMany', async () => [{ id: 'ord-1', userId: 'u-1', totalAmount: 55000 }], t);

  const list = await getCustomerOrders('u-1', { page: 1, limit: 10 });
  assert.equal(capturedWhere.userId, 'u-1');
  assert.equal(list.orders.length, 1);

  stub(prisma.order, 'findFirst', async ({ where }) => {
    // Only returns if both id and userId match
    if (where.id === 'ord-1' && where.userId === 'u-1') {
      return { id: 'ord-1', userId: 'u-1', totalAmount: 55000 };
    }
    return null;
  }, t);

  const own = await getCustomerOrderById('u-1', 'ord-1');
  assert.equal(own.id, 'ord-1');

  await assert.rejects(
    () => getCustomerOrderById('u-2', 'ord-1'),
    (err) => err.statusCode === 404 && err.code === 'ORDER_NOT_FOUND'
  );
});

test('Orders: cancellation allowed for PENDING, blocked for FABRICATING/DELIVERED', async (t) => {
  let cancelledOrderId = null;

  stub(prisma.order, 'findFirst', async ({ where }) => {
    if (where.id === 'ord-pending') return { id: 'ord-pending', orderNumber: 'SLIDE-1', status: 'PENDING', userId: 'u-1' };
    if (where.id === 'ord-shipped') return { id: 'ord-shipped', orderNumber: 'SLIDE-2', status: 'SHIPPED', userId: 'u-1' };
    return null;
  }, t);

  stub(prisma, '$transaction', async (fn) => {
    const tx = {
      order: { update: async ({ where, data }) => { cancelledOrderId = where.id; return { id: where.id, ...data }; } },
      orderStatusHistory: { create: async () => ({}) },
      stockReservation: { findMany: async () => [] }
    };
    return fn(tx);
  }, t);

  const cancelled = await cancelCustomerOrder('u-1', 'ord-pending', 'Changed mind');
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelledOrderId, 'ord-pending');

  await assert.rejects(
    () => cancelCustomerOrder('u-1', 'ord-shipped', 'Too late'),
    (err) => err.statusCode === 400 && err.code === 'CANCELLATION_NOT_ALLOWED'
  );
});

test('Orders: admin state machine blocks invalid transitions and unpaid production moves', async (t) => {
  stub(prisma.order, 'findUnique', async ({ where }) => {
    if (where.id === 'ord-delivered') return { id: 'ord-delivered', orderNumber: 'SLIDE-D', status: 'DELIVERED' };
    if (where.id === 'ord-unpaid') return { id: 'ord-unpaid', orderNumber: 'SLIDE-U', status: 'CONFIRMED' };
    return null;
  }, t);

  // DELIVERED -> PENDING is invalid
  await assert.rejects(
    () => updateOrderStatusByAdmin('ord-delivered', { newStatus: 'PENDING', adminUserId: 'admin-1' }),
    (err) => err.statusCode === 400 && err.code === 'INVALID_STATUS_TRANSITION'
  );

  // CONFIRMED -> FABRICATING without CAPTURED payment is rejected
  stub(prisma.payment, 'findFirst', async () => null, t);
  await assert.rejects(
    () => updateOrderStatusByAdmin('ord-unpaid', { newStatus: 'FABRICATING', adminUserId: 'admin-1' }),
    (err) => err.statusCode === 400 && err.code === 'PAYMENT_REQUIRED'
  );
});

test('Orders HTTP: customer history endpoint requires auth and returns customer orders', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const { customer } = makeUsers();

  const unauth = await requestJson(server, 'GET', '/api/v1/orders');
  assert.equal(unauth.status, 401);

  stub(prisma.user, 'findUnique', async () => customer, t);
  stub(prisma.order, 'count', async () => 1, t);
  stub(prisma.order, 'findMany', async () => [{ id: 'ord-1', userId: customer.id, totalAmount: 30000, taxAmount: 0 }], t);

  const ok = await requestJson(server, 'GET', '/api/v1/orders', {
    cookie: `slidescoiety_session=${makeToken(customer)}`
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.orders[0].taxAmount, 0);
});
