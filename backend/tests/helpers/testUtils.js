import http from 'node:http';
import { generateSessionToken } from '../../src/utils/security.js';

export function stub(target, key, impl, t) {
  const original = target[key];
  target[key] = impl;
  t.after(() => {
    target[key] = original;
  });
}

export function makeUsers() {
  const now = new Date();
  const customer = {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'driver1@slidesociety.com',
    fullName: 'Driver One',
    role: 'CUSTOMER',
    isVerified: true,
    phone: '9876543210',
    createdAt: now,
    updatedAt: now
  };
  const otherCustomer = {
    id: '33333333-3333-3333-3333-333333333333',
    email: 'driver2@slidesociety.com',
    fullName: 'Driver Two',
    role: 'CUSTOMER',
    isVerified: true,
    phone: '9876543211',
    createdAt: now,
    updatedAt: now
  };
  const support = {
    id: '44444444-4444-4444-4444-444444444444',
    email: 'support@slidesociety.com',
    fullName: 'Support Agent',
    role: 'SUPPORT',
    isVerified: true,
    phone: '9876543212',
    createdAt: now,
    updatedAt: now
  };
  const admin = {
    id: '22222222-2222-2222-2222-222222222222',
    email: 'admin@slidesociety.com',
    fullName: 'Slidesociety Admin',
    role: 'ADMIN',
    isVerified: true,
    phone: '9876543299',
    createdAt: now,
    updatedAt: now
  };
  return { customer, otherCustomer, support, admin };
}

export function makeToken(user) {
  return generateSessionToken({ id: user.id, email: user.email, role: user.role });
}

export function requestJson(server, method, path, { body, cookie, headers: extraHeaders } = {}) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const payload = body !== undefined ? JSON.stringify(body) : null;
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
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const text = buf.toString('utf8');
          let parsed = text;
          try {
            parsed = JSON.parse(text);
          } catch {
            // Keep raw text / buffer for non-JSON responses (e.g. PDF stream)
          }
          resolve({ status: res.statusCode, headers: res.headers, body: parsed, rawBuffer: buf });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}
