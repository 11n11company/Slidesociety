import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_CART_STORAGE_KEY,
  sanitizeCartMap,
  loadGuestCart,
  saveGuestCart,
  clearGuestCart
} from '../src/utils/guestCartStorage.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    dump: () => Object.fromEntries(store.entries())
  };
}

test('Guest Cart Storage: save, load, and clear valid cart items', () => {
  const storage = createMemoryStorage();
  const saved = saveGuestCart({ 'moza-r9-v3': 2, 'simlab-p1x': 1 }, storage);
  assert.deepEqual(saved, { 'moza-r9-v3': 2, 'simlab-p1x': 1 });

  const loaded = loadGuestCart(storage);
  assert.deepEqual(loaded, { 'moza-r9-v3': 2, 'simlab-p1x': 1 });

  // Ensure no sensitive fields are stored
  const raw = storage.getItem(GUEST_CART_STORAGE_KEY);
  assert.equal(/token|password|email|payment/i.test(raw), false);

  clearGuestCart(storage);
  assert.deepEqual(loadGuestCart(storage), {});
});

test('Guest Cart Storage: handles malformed JSON and invalid entries safely', () => {
  const storage = createMemoryStorage();
  storage.setItem(GUEST_CART_STORAGE_KEY, '{corrupt-json!!!');
  assert.deepEqual(loadGuestCart(storage), {});
  assert.equal(storage.getItem(GUEST_CART_STORAGE_KEY), null);

  // Reject arrays, negative/zero/float quantities, and unknown products
  storage.setItem(GUEST_CART_STORAGE_KEY, JSON.stringify({
    'valid-prod': 2,
    'invalid-prod': 3,
    'zero-qty': 0,
    'neg-qty': -4,
    'float-qty': 1.5,
    'nan-qty': 'abc',
    '__proto__': 1
  }));

  const clean = loadGuestCart(storage, (id) => id === 'valid-prod');
  assert.deepEqual(clean, { 'valid-prod': 2 });

  assert.deepEqual(sanitizeCartMap(['not-an-object']), {});
  assert.deepEqual(sanitizeCartMap(null), {});
});
