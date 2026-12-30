import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

import {
  isDataUri,
  decodeDataUri,
  buildProductImageProxyUrl,
  parseProductImageProxyUrl,
  resolveIncomingProductImages,
  attachProductImages,
  serializeProductImages
} from '../src/utils/productImages.js';
import { prisma } from '../src/config/db.js';
import {
  updateAdminProduct,
  deleteAdminProduct,
  getAdminProducts
} from '../src/services/adminProduct.service.js';
import { stub } from './helpers/testUtils.js';

const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const SAMPLE_DATA_URI = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;
const SAMPLE_DATA_URI_2 = `data:image/webp;base64,${SAMPLE_PNG_BASE64}`;

test('productImages: externalizes inline base64 data URIs and resolves proxy URLs back safely', () => {
  assert.equal(isDataUri(SAMPLE_DATA_URI), true);
  assert.equal(isDataUri('/hero-backdrop-hd.jpg'), false);
  assert.equal(isDataUri('https://example.com/a.jpg'), false);

  const decoded = decodeDataUri(SAMPLE_DATA_URI);
  assert.ok(decoded);
  assert.equal(decoded.mimeType, 'image/png');
  assert.ok(decoded.buffer.length > 0);

  const updatedAt = new Date('2026-12-30T10:00:00.000Z');
  const rawStored = serializeProductImages([SAMPLE_DATA_URI, SAMPLE_DATA_URI_2, 'https://cdn.example.com/x.jpg']);
  const externalized = attachProductImages(
    { id: 'sim-rig-1', imageUrl: rawStored, updatedAt },
    { externalizeDataUris: true }
  );

  assert.equal(externalized.imageUrl, buildProductImageProxyUrl('sim-rig-1', 0, updatedAt.getTime()));
  assert.equal(externalized.images.length, 3);
  assert.equal(externalized.images[1], buildProductImageProxyUrl('sim-rig-1', 1, updatedAt.getTime()));
  assert.equal(externalized.images[2], 'https://cdn.example.com/x.jpg');
  assert.ok(externalized.imageUrl.length < 120);

  // Parse proxy URL with optional origin prefix
  assert.deepEqual(parseProductImageProxyUrl(`https://slidesociety.vercel.app${externalized.images[1]}`), {
    productId: 'sim-rig-1',
    index: 1
  });

  // Reordering proxy URLs and adding a new photo preserves original base64 values
  const reordered = resolveIncomingProductImages(
    [externalized.images[1], externalized.images[0], 'https://cdn.example.com/new.jpg'],
    rawStored,
    'sim-rig-1'
  );
  assert.deepEqual(reordered, [SAMPLE_DATA_URI_2, SAMPLE_DATA_URI, 'https://cdn.example.com/new.jpg']);
});

test('adminProduct.service: update preserves original base64 images when proxy URLs are echoed back', async (t) => {
  const existingStored = serializeProductImages([SAMPLE_DATA_URI, SAMPLE_DATA_URI_2]);
  let persistedImageUrl = null;

  stub(prisma.product, 'findUnique', async () => ({
    id: 'rig-alpha',
    name: 'Rig Alpha',
    category: 'Cockpit',
    priceInr: 45000,
    stockQuantity: 5,
    reservedQuantity: 0,
    isAvailable: true,
    imageUrl: existingStored,
    updatedAt: new Date('2026-12-30T10:00:00.000Z')
  }), t);

  stub(prisma.product, 'update', async ({ data }) => {
    persistedImageUrl = data.imageUrl;
    return {
      id: 'rig-alpha',
      name: 'Rig Alpha Updated',
      category: 'Cockpit',
      priceInr: 45000,
      stockQuantity: 5,
      reservedQuantity: 0,
      isAvailable: true,
      imageUrl: data.imageUrl,
      updatedAt: new Date('2026-12-30T10:05:00.000Z')
    };
  }, t);

  const res = await updateAdminProduct('rig-alpha', {
    name: 'Rig Alpha Updated',
    images: [
      '/api/v1/products/rig-alpha/image/1?v=12345',
      '/api/v1/products/rig-alpha/image/0?v=12345'
    ]
  });

  // DB received the real reordered data URIs, never virtual proxy URLs
  assert.equal(persistedImageUrl, serializeProductImages([SAMPLE_DATA_URI_2, SAMPLE_DATA_URI]));
  // API response returns lightweight proxy URLs
  assert.ok(res.imageUrl.startsWith('/api/v1/products/rig-alpha/image/0?v='));
});

test('adminProduct.service: delete skips redundant DB update when product is already deactivated', async (t) => {
  let updateCalled = false;

  stub(prisma.product, 'findUnique', async () => ({
    id: 'fsdf',
    name: 'Old Product',
    category: 'Pedals',
    priceInr: 10000,
    stockQuantity: 3,
    reservedQuantity: 0,
    isAvailable: false,
    imageUrl: SAMPLE_DATA_URI,
    _count: { orderItems: 3 }
  }), t);

  stub(prisma.product, 'update', async () => {
    updateCalled = true;
    throw new Error('Should not update an already-deactivated product');
  }, t);

  const res = await deleteAdminProduct('fsdf');
  assert.equal(res.deleted, false);
  assert.equal(res.deactivated, false);
  assert.equal(res.alreadyDeactivated, true);
  assert.equal(updateCalled, false);
  assert.ok(res.product.imageUrl.startsWith('/api/v1/products/fsdf/image/0'));
});

test('adminProduct.service: lite mode omits image blobs and returns minimal dropdown fields', async (t) => {
  let capturedSelect = null;

  stub(prisma.product, 'findMany', async ({ select }) => {
    capturedSelect = select;
    return [
      {
        id: 'p1',
        name: 'Wheelbase 20Nm',
        category: 'Wheelbase',
        priceInr: 85000,
        stockQuantity: 4,
        reservedQuantity: 0,
        isAvailable: true
      }
    ];
  }, t);
  stub(prisma.product, 'count', async () => 1, t);

  const res = await getAdminProducts({ limit: 100, lite: true });
  assert.equal(capturedSelect.imageUrl, undefined);
  assert.equal(res.products.length, 1);
  assert.equal(res.products[0].id, 'p1');
  assert.equal(res.products[0].imageUrl, undefined);
  assert.equal(res.products[0].priceInr, 85000);
});
