import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

import {
  isR2Configured,
  buildR2ObjectKey,
  buildR2PublicUrl,
  signR2PutRequest,
  uploadDataUriToR2,
  offloadProductImagesToR2
} from '../src/services/r2Storage.service.js';

const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const SAMPLE_DATA_URI = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;

test('r2Storage: configuration detection and URL helpers', () => {
  assert.equal(isR2Configured({
    accountId: 'acc123',
    accessKeyId: 'key123',
    secretAccessKey: 'sec123',
    bucketName: 'slidesociety-products',
    publicUrl: 'https://pub-test.r2.dev'
  }), true);

  assert.equal(isR2Configured({
    accountId: 'acc123',
    accessKeyId: '',
    secretAccessKey: 'sec123',
    bucketName: 'slidesociety-products',
    publicUrl: 'https://pub-test.r2.dev'
  }), false);

  assert.equal(
    buildR2PublicUrl('/products/rig/abc.png', 'https://pub-test.r2.dev///'),
    'https://pub-test.r2.dev/products/rig/abc.png'
  );

  const key = buildR2ObjectKey('My Rig / Pro!', Buffer.from('hello'), 'image/webp');
  assert.match(key, /^products\/my-rig-pro\/[a-f0-9]{16}\.webp$/);
});

test('r2Storage: AWS SigV4 signing produces deterministic S3-compatible PUT request', () => {
  const fixedDate = new Date('2026-12-30T12:00:00.000Z');
  const signed = signR2PutRequest({
    config: {
      accountId: '196796298ea86f17be8e7288910c1d30',
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'SECRETEXAMPLE',
      bucketName: 'slidesociety-products',
      publicUrl: 'https://pub-test.r2.dev'
    },
    key: 'products/test-rig/sample.png',
    buffer: Buffer.from('test-bytes'),
    contentType: 'image/png',
    date: fixedDate
  });

  assert.equal(
    signed.url,
    'https://196796298ea86f17be8e7288910c1d30.r2.cloudflarestorage.com/slidesociety-products/products/test-rig/sample.png'
  );
  assert.equal(signed.headers['x-amz-date'], '20261230T120000Z');
  assert.match(
    signed.headers.Authorization,
    /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261230\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/
  );
});

test('r2Storage: uploadDataUriToR2 & offloadProductImagesToR2 only upload inline data URIs', async () => {
  const prev = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
    R2_PUBLIC_URL: process.env.R2_PUBLIC_URL
  };

  process.env.R2_ACCOUNT_ID = 'acc123';
  process.env.R2_ACCESS_KEY_ID = 'key123';
  process.env.R2_SECRET_ACCESS_KEY = 'sec123';
  process.env.R2_BUCKET_NAME = 'slidesociety-products';
  process.env.R2_PUBLIC_URL = 'https://pub-test.r2.dev/';

  const uploadedCalls = [];
  const mockFetch = async (url, init) => {
    uploadedCalls.push({ url, method: init.method, contentType: init.headers['Content-Type'] });
    return { ok: true, status: 200, text: async () => '' };
  };

  try {
    const one = await uploadDataUriToR2(SAMPLE_DATA_URI, 'rig-1', { fetchImpl: mockFetch });
    assert.match(one.url, /^https:\/\/pub-test\.r2\.dev\/products\/rig-1\/[a-f0-9]{16}\.png$/);
    assert.equal(uploadedCalls.length, 1);
    assert.equal(uploadedCalls[0].method, 'PUT');
    assert.equal(uploadedCalls[0].contentType, 'image/png');

    const mixed = await offloadProductImagesToR2(
      [SAMPLE_DATA_URI, 'https://existing.example.com/photo.jpg', '/hero-backdrop-hd.jpg'],
      'rig-1',
      { fetchImpl: mockFetch }
    );
    assert.equal(mixed.length, 3);
    assert.equal(mixed[0], one.url);
    assert.equal(mixed[1], 'https://existing.example.com/photo.jpg');
    assert.equal(mixed[2], '/hero-backdrop-hd.jpg');
    assert.equal(uploadedCalls.length, 2);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
