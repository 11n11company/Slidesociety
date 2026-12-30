const DEFAULT_PRODUCT_IMAGE = '/hero-backdrop-hd.jpg';
const DATA_URI_REGEX = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/i;
const PROXY_IMAGE_REGEX = /\/api\/v1\/products\/([^/?#]+)\/image\/(\d+)(?:[?#].*)?$/;

/**
 * Returns true if the given string is an inline base64 data URI.
 */
export function isDataUri(value) {
  return typeof value === 'string' && value.trimStart().toLowerCase().startsWith('data:');
}

/**
 * Decodes a base64 image data URI into `{ mimeType, buffer }`, or null if invalid.
 */
export function decodeDataUri(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(DATA_URI_REGEX);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const base64Data = match[2].replace(/\s+/g, '');
  try {
    const buffer = Buffer.from(base64Data, 'base64');
    if (!buffer || buffer.length === 0) return null;
    return { mimeType, buffer };
  } catch {
    return null;
  }
}

/**
 * Builds the lightweight cacheable API path for an inline product image.
 */
export function buildProductImageProxyUrl(productId, index = 0, version = null) {
  const safeId = encodeURIComponent(String(productId));
  const qs = version ? `?v=${encodeURIComponent(String(version))}` : '';
  return `/api/v1/products/${safeId}/image/${index}${qs}`;
}

/**
 * Parses a proxy image URL back into `{ productId, index }` if it matches our route.
 */
export function parseProductImageProxyUrl(url) {
  if (typeof url !== 'string') return null;
  const match = url.trim().match(PROXY_IMAGE_REGEX);
  if (!match) return null;
  try {
    return {
      productId: decodeURIComponent(match[1]),
      index: parseInt(match[2], 10)
    };
  } catch {
    return null;
  }
}

/**
 * Resolves incoming image URLs on product update so any proxy URLs echoed back
 * from the client map back to the original stored DB image values (preventing
 * self-referential URL overwrites or data loss).
 */
export function resolveIncomingProductImages(incomingImages, existingRawImageUrl, productId) {
  if (!Array.isArray(incomingImages)) return incomingImages;
  const existingImages = parseProductImages(existingRawImageUrl);
  return incomingImages
    .map((item) => {
      if (typeof item !== 'string') return '';
      const trimmed = item.trim();
      if (!trimmed) return '';
      const proxy = parseProductImageProxyUrl(trimmed);
      if (proxy && proxy.productId === String(productId)) {
        return existingImages[proxy.index] || '';
      }
      return trimmed;
    })
    .filter(Boolean);
}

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
 * Returns a product's version token for cache-busting image proxy URLs.
 */
function getProductVersion(product) {
  if (!product?.updatedAt) return null;
  const ts = new Date(product.updatedAt).getTime();
  return Number.isFinite(ts) && ts > 0 ? ts : null;
}

/**
 * Replaces inline data URIs with lightweight cacheable `/api/v1/products/:id/image/:index` URLs.
 */
export function externalizeProductImageUrls(images, productId, version = null) {
  if (!productId || !Array.isArray(images)) return images;
  return images.map((img, idx) =>
    isDataUri(img) ? buildProductImageProxyUrl(productId, idx, version) : img
  );
}

/**
 * Normalizes a product record so `imageUrl` is always the primary URL string
 * and `images` is always the full array of product photo strings.
 * When `externalizeDataUris` is true, inline base64 data URIs are replaced with
 * cacheable proxy URLs so JSON list/detail payloads stay tiny.
 */
export function attachProductImages(product, { externalizeDataUris = false } = {}) {
  if (!product) return product;
  const rawImages = parseProductImages(product.images?.length ? product.images : product.imageUrl);
  const images = externalizeDataUris && product.id
    ? externalizeProductImageUrls(rawImages, product.id, getProductVersion(product))
    : rawImages;
  return {
    ...product,
    imageUrl: images[0],
    images
  };
}

export function attachProductImagesList(products, options = {}) {
  if (!Array.isArray(products)) return [];
  return products.map((p) => attachProductImages(p, options));
}
