import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

import {
  reserveStockForOrder,
  confirmReservationForOrder,
  releaseReservationForOrder,
  expireStaleReservations
} from '../src/services/inventoryReservation.service.js';

function createInMemoryInventoryTx(initialProducts = {}, initialReservations = []) {
  const products = structuredClone(initialProducts);
  const reservations = [...initialReservations];
  const lockOrder = [];
  const orders = new Map();
  const statusHistory = [];

  const tx = {
    $queryRaw: async (strings, ...values) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
      if (sql.includes('FROM "Product"')) {
        const prodId = values[0];
        lockOrder.push(prodId);
        const p = products[prodId];
        return p ? [p] : [];
      }
      if (sql.includes('UPDATE "StockReservation"')) {
        const resId = values[0];
        const r = reservations.find((item) => item.id === resId && item.status === 'RESERVED');
        if (!r) return [];
        r.status = 'EXPIRED';
        r.releasedAt = new Date();
        return [r];
      }
      return [];
    },
    product: {
      update: async ({ where, data }) => {
        const p = products[where.id];
        if (data.reservedQuantity?.increment) p.reservedQuantity += data.reservedQuantity.increment;
        if (data.reservedQuantity?.decrement) p.reservedQuantity -= data.reservedQuantity.decrement;
        if (data.stockQuantity?.increment) p.stockQuantity += data.stockQuantity.increment;
        if (data.stockQuantity?.decrement) p.stockQuantity -= data.stockQuantity.decrement;
        return p;
      }
    },
    stockReservation: {
      create: async ({ data }) => {
        const rec = { id: `res-${reservations.length + 1}`, ...data };
        reservations.push(rec);
        return rec;
      },
      findMany: async ({ where }) => reservations.filter((r) => r.orderId === where.orderId),
      update: async ({ where, data }) => {
        const r = reservations.find((item) => item.id === where.id);
        Object.assign(r, data);
        return r;
      }
    },
    order: {
      update: async ({ where, data }) => {
        orders.set(where.id, { id: where.id, ...data });
        return orders.get(where.id);
      }
    },
    orderStatusHistory: {
      create: async ({ data }) => {
        statusHistory.push(data);
        return data;
      }
    }
  };

  return { tx, products, reservations, lockOrder, orders, statusHistory };
}

test('Inventory: reserves stock, calculates available stock, and blocks overselling across simultaneous reservations', async () => {
  const { tx, products, lockOrder } = createInMemoryInventoryTx({
    'prod-b': { id: 'prod-b', name: 'Pedals', isAvailable: true, stockQuantity: 5, reservedQuantity: 0 },
    'prod-a': { id: 'prod-a', name: 'Base', isAvailable: true, stockQuantity: 3, reservedQuantity: 0 }
  });

  // 1. Reserve 2 of prod-a and 3 of prod-b (also verifies sorted deadlock-safe lock order: prod-a then prod-b)
  await reserveStockForOrder(tx, {
    orderId: 'ord-1',
    items: [
      { productId: 'prod-b', quantity: 3 },
      { productId: 'prod-a', quantity: 2 }
    ]
  });

  assert.deepEqual(lockOrder, ['prod-a', 'prod-b']);
  assert.equal(products['prod-a'].reservedQuantity, 2);
  assert.equal(products['prod-a'].stockQuantity - products['prod-a'].reservedQuantity, 1); // 1 available
  assert.equal(products['prod-b'].reservedQuantity, 3);

  // 2. Second simultaneous reservation requesting 2 of prod-a must fail (only 1 available)
  await assert.rejects(
    () => reserveStockForOrder(tx, {
      orderId: 'ord-2',
      items: [{ productId: 'prod-a', quantity: 2 }]
    }),
    (err) => err.statusCode === 400 && err.code === 'INSUFFICIENT_STOCK'
  );
  // Available stock was not corrupted
  assert.equal(products['prod-a'].reservedQuantity, 2);
});

test('Inventory: confirms reservation on capture and restores physical stock on confirmed cancellation', async () => {
  const { tx, products, reservations } = createInMemoryInventoryTx({
    'prod-1': { id: 'prod-1', name: 'Cockpit', isAvailable: true, stockQuantity: 10, reservedQuantity: 0 }
  });

  await reserveStockForOrder(tx, {
    orderId: 'ord-1',
    items: [{ productId: 'prod-1', quantity: 4 }]
  });
  assert.equal(products['prod-1'].reservedQuantity, 4);
  assert.equal(products['prod-1'].stockQuantity, 10);

  // Payment captured -> confirm reservation
  const conf = await confirmReservationForOrder(tx, 'ord-1');
  assert.equal(conf.confirmedCount, 1);
  assert.equal(products['prod-1'].stockQuantity, 6);
  assert.equal(products['prod-1'].reservedQuantity, 0);
  assert.equal(reservations[0].status, 'CONFIRMED');

  // Idempotent second confirm does NOT double-deduct
  const conf2 = await confirmReservationForOrder(tx, 'ord-1');
  assert.equal(conf2.alreadyConfirmed, true);
  assert.equal(products['prod-1'].stockQuantity, 6);

  // Cancellation of confirmed order restores physical stock
  const rel = await releaseReservationForOrder(tx, 'ord-1', { reason: 'Customer cancelled' });
  assert.equal(rel.releasedCount, 1);
  assert.equal(products['prod-1'].stockQuantity, 10);

  // Duplicate release does NOT double-restore
  const rel2 = await releaseReservationForOrder(tx, 'ord-1', { reason: 'Duplicate' });
  assert.equal(rel2.releasedCount, 0);
  assert.equal(products['prod-1'].stockQuantity, 10);
});

test('Inventory: pending reservation release restores reservedQuantity without altering physical stock', async () => {
  const { tx, products } = createInMemoryInventoryTx({
    'prod-1': { id: 'prod-1', name: 'Seat', isAvailable: true, stockQuantity: 8, reservedQuantity: 0 }
  });

  await reserveStockForOrder(tx, { orderId: 'ord-pend', items: [{ productId: 'prod-1', quantity: 3 }] });
  assert.equal(products['prod-1'].reservedQuantity, 3);

  await releaseReservationForOrder(tx, 'ord-pend');
  assert.equal(products['prod-1'].reservedQuantity, 0);
  assert.equal(products['prod-1'].stockQuantity, 8);
});

test('Inventory: expireStaleReservations releases expired holds and cancels unpaid orders', async () => {
  const pastDate = new Date(Date.now() - 60_000);
  const { tx, products, reservations, orders, statusHistory } = createInMemoryInventoryTx(
    { 'prod-1': { id: 'prod-1', name: 'Wheel', isAvailable: true, stockQuantity: 5, reservedQuantity: 2 } },
    [{
      id: 'res-exp-1',
      orderId: 'ord-exp-1',
      productId: 'prod-1',
      quantity: 2,
      status: 'RESERVED',
      expiresAt: pastDate,
      order: { id: 'ord-exp-1', orderNumber: 'SLIDE-EXP-1', status: 'PENDING' }
    }]
  );

  const fakePrisma = {
    stockReservation: {
      findMany: async () => reservations.filter((r) => r.status === 'RESERVED' && r.expiresAt <= new Date())
    },
    $transaction: async (fn) => fn(tx)
  };

  const count = await expireStaleReservations(fakePrisma);
  assert.equal(count, 1);
  assert.equal(reservations[0].status, 'EXPIRED');
  assert.equal(products['prod-1'].reservedQuantity, 0);
  assert.equal(orders.get('ord-exp-1').status, 'CANCELLED');
  assert.equal(statusHistory.length, 1);
});
