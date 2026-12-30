import crypto from 'node:crypto';
import {
  getAllProducts,
  getProductById,
  getAllCategories,
  getProductImagePayload
} from '../services/product.service.js';
import { ApiResponse } from '../utils/apiResponse.js';

export async function getProducts(req, res, next) {
  try {
    const { category, search, minPrice, maxPrice, page, limit } = req.query;
    const sortBy = req.query.sortBy || req.query.sort;

    // Validate minPrice
    if (minPrice !== undefined && minPrice !== '') {
      const numMin = Number(minPrice);
      if (isNaN(numMin) || numMin < 0) {
        return ApiResponse.error(res, 'Invalid minPrice: must be a non-negative number', 400);
      }
    }

    // Validate maxPrice
    if (maxPrice !== undefined && maxPrice !== '') {
      const numMax = Number(maxPrice);
      if (isNaN(numMax) || numMax < 0) {
        return ApiResponse.error(res, 'Invalid maxPrice: must be a non-negative number', 400);
      }
    }

    // Validate price range bounds
    if (
      minPrice !== undefined &&
      minPrice !== '' &&
      maxPrice !== undefined &&
      maxPrice !== ''
    ) {
      if (Number(minPrice) > Number(maxPrice)) {
        return ApiResponse.error(res, 'Minimum price cannot exceed maximum price', 400);
      }
    }

    // Validate pagination parameters
    if (page !== undefined && page !== '') {
      const numPage = parseInt(page, 10);
      if (isNaN(numPage) || numPage < 1) {
        return ApiResponse.error(res, 'Invalid page: must be a positive integer', 400);
      }
    }

    if (limit !== undefined && limit !== '') {
      const numLimit = parseInt(limit, 10);
      if (isNaN(numLimit) || numLimit < 1) {
        return ApiResponse.error(res, 'Invalid limit: must be a positive integer', 400);
      }
    }

    const result = await getAllProducts({
      category,
      search,
      minPrice,
      maxPrice,
      sortBy,
      page,
      limit
    });

    const responsePayload = {
      count: result.products.length,
      products: result.products
    };

    if (result.pagination) {
      responsePayload.pagination = result.pagination;
    }

    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    return ApiResponse.success(res, responsePayload, 'Product catalogue retrieved successfully');
  } catch (error) {
    next(error);
  }
}

export async function getProduct(req, res, next) {
  try {
    const { id } = req.params;
    const product = await getProductById(id);
    if (!product) {
      return ApiResponse.error(res, `Product with ID "${id}" was not found`, 404);
    }
    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    return ApiResponse.success(res, product, 'Product details retrieved successfully');
  } catch (error) {
    next(error);
  }
}

export async function getProductImage(req, res, next) {
  try {
    const { id, index } = req.params;
    const imgIndex = parseInt(index, 10);
    if (!Number.isInteger(imgIndex) || imgIndex < 0 || imgIndex > 20) {
      return ApiResponse.error(res, 'Invalid image index', 400);
    }

    const payload = await getProductImagePayload(id, imgIndex);
    if (!payload) {
      return ApiResponse.error(res, 'Product image not found', 404);
    }

    if (payload.redirectUrl) {
      res.set('Cache-Control', 'public, max-age=3600');
      return res.redirect(302, payload.redirectUrl);
    }

    const etag = `"${crypto.createHash('sha1').update(payload.buffer).digest('base64url').slice(0, 16)}"`;
    res.set('Content-Type', payload.mimeType);
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('ETag', etag);
    res.set(
      'Cache-Control',
      req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
    );

    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    return res.status(200).send(payload.buffer);
  } catch (error) {
    next(error);
  }
}

export async function getCategories(req, res, next) {
  try {
    const categories = await getAllCategories();
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return ApiResponse.success(res, categories, 'Categories retrieved successfully');
  } catch (error) {
    next(error);
  }
}

