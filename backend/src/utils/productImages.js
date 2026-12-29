const DEFAULT_PRODUCT_IMAGE = '/hero-backdrop-hd.jpg';

/**
 * Parses a Product.imageUrl column (either a single URL/data-URI or a JSON-encoded
 * array of image strings) into a clean array of non-empty image strings.
 */
export function parseProductImages(rawImageUrl) {
  if (Array.isArray(rawImageUrl)) {
    const cleaned = rawImageUrl
      .map((s) => (typeof s === 'string' ? s.trim() : ''))
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : [DEFAULT_PRODUCT_IMAGE];
  }

  if (typeof rawImageUrl === 'string') {
    const trimmed = rawImageUrl.trim();
    if (!trimmed) return [DEFAULT_PRODUCT_IMAGE];

    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const cleaned = parsed
            .map((s) => (typeof s === 'string' ? s.trim() : ''))
            .filter(Boolean);
          if (cleaned.length > 0) return cleaned;
        }
      } catch {
        // Fall back to treating raw string as a single URL
      }
    }

    return [trimmed];
  }

  return [DEFAULT_PRODUCT_IMAGE];
}

/**
 * Returns the primary (cover) image URL for a Product.imageUrl field.
 */
export function getPrimaryProductImage(rawImageUrl) {
  return parseProductImages(rawImageUrl)[0];
}

/**
 * Serializes an array of images (or fallback single imageUrl) for storage in
 * Product.imageUrl (@db.Text). Single-image products remain plain strings for
 * 100% backward compatibility.
 */
export function serializeProductImages(images, fallbackImageUrl) {
  const list = Array.isArray(images)
    ? images.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
    : [];

  if (list.length > 1) {
    return JSON.stringify(list.slice(0, 8));
  }
  if (list.length === 1) {
    return list[0];
  }
  if (typeof fallbackImageUrl === 'string' && fallbackImageUrl.trim()) {
    return fallbackImageUrl.trim();
  }
  return DEFAULT_PRODUCT_IMAGE;
}

/**
 * Normalizes a product record so `imageUrl` is always the primary URL string
 * and `images` is always the full array of product photo strings.
 */
export function attachProductImages(product) {
  if (!product) return product;
  const images = parseProductImages(product.images?.length ? product.images : product.imageUrl);
  return {
    ...product,
    imageUrl: images[0],
    images
  };
}

export function attachProductImagesList(products) {
  if (!Array.isArray(products)) return [];
  return products.map(attachProductImages);
}
