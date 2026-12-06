export const GUEST_CART_STORAGE_KEY = 'slidescoiety_guest_cart_v1';

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Sanitize an untrusted cart map ({ [productId]: quantity }).
 * Drops non-plain objects, invalid keys, non-positive/non-integer quantities,
 * and unknown product IDs when an `isValidProduct` predicate is supplied.
 */
export function sanitizeCartMap(raw, isValidProduct = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  const sanitized = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== 'string') continue;
    const productId = key.trim();
    if (!productId || productId.length > 160 || BLOCKED_KEYS.has(productId)) continue;
    if (typeof isValidProduct === 'function' && !isValidProduct(productId)) continue;

    const qty = Number(value);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) continue;

    sanitized[productId] = qty;
  }

  return sanitized;
}

/**
 * Safely read and validate guest cart items from localStorage.
 */
export function loadGuestCart(storage = globalThis?.localStorage, isValidProduct = null) {
  if (!storage || typeof storage.getItem !== 'function') return {};
  try {
    const rawText = storage.getItem(GUEST_CART_STORAGE_KEY);
    if (!rawText) return {};
    const parsed = JSON.parse(rawText);
    const clean = sanitizeCartMap(parsed, isValidProduct);
    if (Object.keys(clean).length === 0 && typeof storage.removeItem === 'function') {
      storage.removeItem(GUEST_CART_STORAGE_KEY);
    }
    return clean;
  } catch {
    try {
      storage.removeItem?.(GUEST_CART_STORAGE_KEY);
    } catch {
      // Ignore storage cleanup errors
    }
    return {};
  }
}

/**
 * Persist sanitized guest cart items to localStorage (only productId -> qty).
 */
export function saveGuestCart(cartMap, storage = globalThis?.localStorage, isValidProduct = null) {
  if (!storage || typeof storage.setItem !== 'function') return {};
  const clean = sanitizeCartMap(cartMap, isValidProduct);
  try {
    if (Object.keys(clean).length === 0) {
      storage.removeItem?.(GUEST_CART_STORAGE_KEY);
    } else {
      storage.setItem(GUEST_CART_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore quota / privacy mode storage errors
  }
  return clean;
}

/**
 * Clear persisted guest cart from localStorage.
 */
export function clearGuestCart(storage = globalThis?.localStorage) {
  try {
    storage?.removeItem?.(GUEST_CART_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}
