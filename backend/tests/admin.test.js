import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

import app from '../src/app.js';
import { prisma } from '../src/config/db.js';
import {
  createAdminProduct,
  updateAdminProduct,
  deleteAdminProduct,
  updateProductStock
} from '../src/services/adminProduct.service.js';
import { stub, makeUsers, makeToken, requestJson } from './helpers/testUtils.js';

test('Admin Products: create, update, safe deactivation when historical orders exist, and inventory adjustment', async (t) => {
  // 1. Create product
  stub(prisma.product, 'findUnique', async () => null, t);
  stub(prisma.product, 'create', async ({ data }) => ({ ...data, createdAt: new Date(), updatedAt: new Date() }), t);

  const created = await createAdminProduct({
    id: 'test-direct-drive-pro',
    name: 'Test Direct Drive Pro',
    category: 'Wheelbase',
    priceInr: 79999,
    stockQuantity: 12,
    specDescription: '20Nm direct drive motor'
  });
  assert.equal(created.priceInr, 79999);
  assert.equal(created.stockQuantity, 12);

  // 2. Edit product
  stub(prisma.product, 'findUnique', async () => ({
    id: 'prod-1',
    name: 'Old Name',
    category: 'Wheelbase',
    priceInr: 50000,
    stockQuantity: 10,
    reservedQuantity: 2
  }), t);
  stub(prisma.product, 'update', async ({ data }) => ({ id: 'prod-1', category: 'Wheelbase', stockQuantity: 10, reservedQuantity: 2, ...data }), t);

  const updated = await updateAdminProduct('prod-1', { priceInr: 52000 });
  assert.equal(updated.priceInr, 52000);

  // 3. Safe deactivation when product has historical orderItems
  stub(prisma.product, 'findUnique', async () => ({
    id: 'prod-hist',
    name: 'Ordered Rig',
    _count: { orderItems: 3 }
  }), t);
  let deactivatedFlag = null;
  stub(prisma.product, 'update', async ({ data }) => {
    deactivatedFlag = data.isAvailable;
    return { id: 'prod-hist', name: 'Ordered Rig', priceInr: 40000, stockQuantity: 5, reservedQuantity: 0, ...data };
  }, t);

  const delRes = await deleteAdminProduct('prod-hist');
  assert.equal(delRes.deleted, false);
  assert.equal(delRes.deactivated, true);
  assert.equal(deactivatedFlag, false);

  // 4. Inventory adjustment rejects setting stock below reservedQuantity
  stub(prisma, '$transaction', async (fn) => {
    const tx = {
      product: {
        findUnique: async () => ({
          id: 'prod-inv',
          name: 'Pedals',
          stockQuantity: 10,
          reservedQuantity: 4
        })
      }
    };
    return fn(tx);
  }, t);

  await assert.rejects(
    () => updateProductStock('prod-inv', { stockQuantity: 2 }),
    (err) => err.statusCode === 400 && err.code === 'NEGATIVE_INVENTORY_PROHIBITED'
  );
});

test('Admin RBAC HTTP: ADMIN allowed, CUSTOMER and SUPPORT strictly blocked (403) across admin endpoints', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());

  const { customer, support, admin } = makeUsers();

  stub(prisma.user, 'findUnique', async ({ where }) => {
    if (where.id === customer.id) return customer;
    if (where.id === support.id) return support;
    if (where.id === admin.id) return admin;
    return null;
  }, t);

  const customerToken = makeToken(customer);
  const supportToken = makeToken(support);
  const adminToken = makeToken(admin);

  const adminPaths = [
    '/api/v1/admin/overview',
    '/api/v1/admin/orders',
    '/api/v1/admin/products',
    '/api/v1/admin/inventory',
    '/api/v1/admin/customers',
    '/api/v1/admin/shipments',
    '/api/v1/admin/reviews'
  ];

  // Both CUSTOMER and SUPPORT must be rejected (403) on all ADMIN-only endpoints
  for (const path of adminPaths) {
    const custRes = await requestJson(server, 'GET', path, { cookie: `slidescoiety_session=${customerToken}` });
    assert.equal(custRes.status, 403, `Expected 403 for CUSTOMER on ${path}`);

    const suppRes = await requestJson(server, 'GET', path, { cookie: `slidescoiety_session=${supportToken}` });
    assert.equal(suppRes.status, 403, `Expected 403 for SUPPORT on ${path}`);
  }

  // Stub DB reads for ADMIN dashboard overview -> 200
  stub(prisma.order, 'aggregate', async () => ({ _sum: { totalAmount: 100000 } }), t);
  stub(prisma.order, 'count', async () => 2, t);
  stub(prisma.user, 'count', async () => 5, t);
  stub(prisma.product, 'count', async () => 65, t);
  stub(prisma.order, 'findMany', async () => [], t);

  const adminOverview = await requestJson(server, 'GET', '/api/v1/admin/overview', {
    cookie: `slidescoiety_session=${adminToken}`
  });
  assert.equal(adminOverview.status, 200);
  assert.equal(adminOverview.body.success, true);
  assert.equal(adminOverview.body.data.products.total, 65);
});
