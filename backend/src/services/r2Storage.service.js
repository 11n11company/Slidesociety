import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { decodeDataUri, isDataUri } from '../utils/productImages.js';

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg'
};

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

export function getR2Config() {
  return {
    accountId: (process.env.R2_ACCOUNT_ID || env.R2_ACCOUNT_ID || '').trim(),
    accessKeyId: (process.env.R2_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID || '').trim(),
    secretAccessKey: (process.env.R2_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY || '').trim(),
    bucketName: (process.env.R2_BUCKET_NAME || env.R2_BUCKET_NAME || '').trim(),
    publicUrl: (process.env.R2_PUBLIC_URL || env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '')
  };
}

/**
 * Returns true when all required Cloudflare R2 environment variables are configured.
 */
export function isR2Configured(cfg = getR2Config()) {
  return Boolean(
    cfg.accountId &&
    cfg.accessKeyId &&
    cfg.secretAccessKey &&
    cfg.bucketName &&
    cfg.publicUrl
  );
}

export function sanitizeR2Segment(value) {
  return String(value || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'item';
}

export function buildR2ObjectKey(productId, buffer, mimeType) {
  const safeId = sanitizeR2Segment(productId);
  const hash = sha256Hex(buffer).slice(0, 16);
  const ext = MIME_TO_EXT[(mimeType || '').toLowerCase()] || 'bin';
  return `products/${safeId}/${hash}.${ext}`;
}

export function buildR2PublicUrl(key, publicUrl = getR2Config().publicUrl) {
  const cleanBase = String(publicUrl || '').replace(/\/+$/, '');
  const cleanKey = String(key || '').replace(/^\/+/, '');
  return `${cleanBase}/${cleanKey}`;
}

/**
 * Signs an S3-compatible PUT request for Cloudflare R2 using AWS Signature V4.
 */
export function signR2PutRequest({
  config = getR2Config(),
  key,
  buffer,
  contentType = 'application/octet-stream',
  cacheControl = 'public, max-age=31536000, immutable',
  date = new Date()
}) {
  const region = 'auto';
  const service = 's3';
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const cleanKey = String(key).replace(/^\/+/, '');
  const canonicalUri = `/${encodeRfc3986(config.bucketName)}/${cleanKey
    .split('/')
    .map(encodeRfc3986)
    .join('/')}`;

  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(buffer);

  const canonicalHeadersMap = {
    'cache-control': cacheControl,
    'content-type': contentType,
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate
  };

  const sortedHeaderNames = Object.keys(canonicalHeadersMap).sort();
  const canonicalHeaders = sortedHeaderNames
    .map((name) => `${name}:${canonicalHeadersMap[name]}\n`)
    .join('');
  const signedHeaders = sortedHeaderNames.join(';');

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign)
    .digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url: `https://${host}${canonicalUri}`,
    headers: {
      'Cache-Control': cacheControl,
      'Content-Type': contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization
    }
  };
}

/**
 * Uploads a raw Buffer to Cloudflare R2 and returns its public HTTPS URL.
 */
export async function uploadBufferToR2({
  key,
  buffer,
  contentType = 'application/octet-stream',
  cacheControl = 'public, max-age=31536000, immutable',
  fetchImpl = fetch
}) {
  const config = getR2Config();
  if (!isR2Configured(config)) {
    throw new Error('Cloudflare R2 storage is not fully configured.');
  }

  const { url, headers } = signR2PutRequest({
    config,
    key,
    buffer,
    contentType,
    cacheControl
  });

  const response = await fetchImpl(url, {
    method: 'PUT',
    headers,
    body: buffer
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const err = new Error(
      `R2 upload failed with HTTP ${response.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`
    );
    err.statusCode = 502;
    err.code = 'R2_UPLOAD_FAILED';
    throw err;
  }

  return buildR2PublicUrl(key, config.publicUrl);
}

/**
 * Decodes an inline base64 data URI and uploads it to R2 under a deterministic content-hash key.
 */
export async function uploadDataUriToR2(dataUri, productId, options = {}) {
  const decoded = decodeDataUri(dataUri);
  if (!decoded) {
    throw new Error('Invalid base64 image data URI.');
  }
  const key = buildR2ObjectKey(productId, decoded.buffer, decoded.mimeType);
  const publicUrl = await uploadBufferToR2({
    key,
    buffer: decoded.buffer,
    contentType: decoded.mimeType,
    ...options
  });
  return {
    key,
    url: publicUrl,
    byteLength: decoded.buffer.length,
    mimeType: decoded.mimeType
  };
}

/**
 * Replaces any inline data URIs in an image list with uploaded Cloudflare R2 public URLs.
 * Existing HTTP(S) or relative asset paths pass through unchanged.
 */
export async function offloadProductImagesToR2(images, productId, options = {}) {
  if (!Array.isArray(images) || images.length === 0) return images;
  if (!isR2Configured()) return images;

  const uploaded = [];
  for (const item of images) {
    if (typeof item === 'string' && isDataUri(item)) {
      const res = await uploadDataUriToR2(item, productId, options);
      uploaded.push(res.url);
    } else if (typeof item === 'string' && item.trim()) {
      uploaded.push(item.trim());
    }
  }
  return uploaded;
}
