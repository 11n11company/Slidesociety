import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

import app from '../src/app.js';
import { prisma } from '../src/config/db.js';
import {
  addToWishlist,
  removeFromWishlist,
  mergeGuestWishlist
} from '../src/services/wishlist.service.js';
import {
  checkReviewEligibility,
  createReview,
  updateCustomerReview,
  moderateReview
} from '../src/services/review.service.js';
import { stub, makeUsers, makeToken, requestJson } from './helpers/testUtils.js';

test('Catalog: product listing, category filter, search, sorting, and pagination via HTTP', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());

  const res = await requestJson(server, 'GET', '/api/v1/products?category=Wheelbase&search=Direct&sortBy=price_asc&page=1&limit=5');
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.ok(Array.isArray(res.body.data.products));
  assert.ok(res.body.data.pagination);
  assert.equal(res.body.data.pagination.page, 1);
  assert.equal(res.body.data.pagination.limit, 5);
});

test('Wishlist: add, duplicate prevention, remove, and guest-to-account merge', async (t) => {
  const items = new Map();

  stub(prisma.product, 'findUnique', async ({ where }) => (
    where.id === 'prod-1' ? { id: 'prod-1', name: 'Wheelbase' } : null
  ), t);
  stub(prisma.wishlistItem, 'findUnique', async ({ where }) => {
    const key = `${where.userId_productId.userId}:${where.userId_productId.productId}`;
    return items.get(key) || null;
  }, t);
  stub(prisma.wishlistItem, 'create', async ({ data }) => {
    const rec = { id: `wl-${items.size + 1}`, ...data };
    items.set(`${data.userId}:${data.productId}`, rec);
    return rec;
  }, t);
  stub(prisma.wishlistItem, 'deleteMany', async ({ where }) => {
    const key = `${where.userId}:${where.productId}`;
    const existed = items.delete(key);
    return { count: existed ? 1 : 0 };
  }, t);
  stub(prisma.product, 'findMany', async () => [{ id: 'prod-1' }], t);
  stub(prisma.wishlistItem, 'findMany', async ({ where }) => {
    return [...items.values()].filter((i) => i.userId === where.userId);
  }, t);
  stub(prisma.wishlistItem, 'upsert', async ({ create }) => {
    const rec = { id: `wl-${items.size + 1}`, ...create };
    items.set(`${create.userId}:${create.productId}`, rec);
    return rec;
  }, t);

  const added = await addToWishlist('u-1', 'prod-1');
  assert.equal(added.productId, 'prod-1');

  const dup = await addToWishlist('u-1', 'prod-1');
  assert.equal(dup.id, added.id);
  assert.equal(items.size, 1);

  const removed = await removeFromWishlist('u-1', 'prod-1');
  assert.equal(removed.removed, true);
  assert.equal(items.size, 0);

  const merged = await mergeGuestWishlist('u-1', ['prod-1', 'prod-1', 'nonexistent']);
  assert.ok(merged);
  assert.equal(items.size, 1);
});

test('Reviews: verified purchase eligibility, review creation, ownership check, and admin moderation', async (t) => {
  // 1. User without delivered/paid purchase is ineligible
  stub(prisma.productReview, 'findUnique', async () => null, t);
  stub(prisma.order, 'findFirst', async () => null, t);

  const noPurch = await checkReviewEligibility('u-no-order', 'prod-1');
  assert.equal(noPurch.canReview, false);

  // 2. Verified buyer is eligible and can submit a review
  stub(prisma.product, 'findUnique', async () => ({ id: 'prod-1', name: 'Pedals' }), t);
  stub(prisma.order, 'findFirst', async () => ({
    id: 'ord-verified-1',
    orderNumber: 'SLIDE-1001',
    status: 'DELIVERED',
    createdAt: new Date(),
    payments: [{ status: 'CAPTURED' }]
  }), t);

  const elig = await checkReviewEligibility('u-buyer', 'prod-1');
  assert.equal(elig.canReview, true);

  let createdReview = null;
  stub(prisma.productReview, 'create', async ({ data }) => {
    createdReview = { id: 'rev-1', ...data };
    return createdReview;
  }, t);
  stub(prisma.productReview, 'findMany', async () => [{ rating: 5 }], t);
  stub(prisma.product, 'update', async () => ({}), t);

  const rev = await createReview('u-buyer', 'prod-1', {
    rating: 5,
    title: 'Rock solid',
    comment: 'Zero flex under heavy braking.'
  });
  assert.equal(rev.orderId, 'ord-verified-1');
  assert.equal(rev.status, 'PENDING');

  // 3. Ownership check blocks another user from editing review
  stub(prisma.productReview, 'findUnique', async () => ({
    id: 'rev-1',
    userId: 'u-buyer',
    productId: 'prod-1'
  }), t);

  await assert.rejects(
    () => updateCustomerReview('u-other', 'rev-1', { rating: 1, title: 'Hijack', comment: 'Bad' }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
  );

  // 4. Admin moderation updates status to REJECTED
  stub(prisma.productReview, 'update', async ({ data }) => ({
    id: 'rev-1',
    productId: 'prod-1',
    status: data.status,
    moderationNote: data.moderationNote
  }), t);

  const mod = await moderateReview('admin-1', 'rev-1', {
    status: 'REJECTED',
    moderationNote: 'Spam link'
  });
  assert.equal(mod.status, 'REJECTED');
  assert.equal(mod.moderationNote, 'Spam link');
});
