import { verifySessionToken } from '../utils/security.js';
import { prisma } from '../config/db.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';

const CLEAR_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax'
};

const USER_CACHE_TTL_MS = 30 * 1000;
const USER_CACHE_MAX_SIZE = 500;
const authUserCache = new Map();

export function invalidateAuthUserCache(userId = null) {
  if (!userId) {
    authUserCache.clear();
    return;
  }
  authUserCache.delete(String(userId));
}

async function resolveSessionUser(userId) {
  const useCache = process.env.NODE_ENV !== 'test';
  const key = String(userId);
  if (useCache) {
    const cached = authUserCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.user;
    }
    if (cached) authUserCache.delete(key);
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      isVerified: true,
      phone: true,
      createdAt: true,
      updatedAt: true
    }
  });

  if (useCache && user) {
    if (authUserCache.size >= USER_CACHE_MAX_SIZE) {
      const oldestKey = authUserCache.keys().next().value;
      if (oldestKey !== undefined) authUserCache.delete(oldestKey);
    }
    authUserCache.set(key, {
      user,
      expiresAt: Date.now() + USER_CACHE_TTL_MS
    });
  }

  return user;
}

/**
 * Authenticates requests via HTTP-only cookie or Authorization Bearer header
 */
export async function authenticateCustomer(req, res, next) {
  try {
    let token = null;

    // 1. Check HTTP-only cookie first (primary browser auth)
    if (req.cookies && req.cookies.slidesociety_session) {
      token = req.cookies.slidesociety_session;
    } 
    // 2. Check Authorization Bearer header (for API / CLI client testing)
    else if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication required. Please sign in to your Driver Account.'
        }
      });
    }

    const decoded = verifySessionToken(token);
    if (!decoded || !decoded.id) {
      // Clear invalid cookie if present
      res.clearCookie('slidesociety_session', CLEAR_COOKIE_OPTIONS);
      return res.status(401).json({
        success: false,
        error: {
          code: 'SESSION_EXPIRED',
          message: 'Your session has expired. Please sign in again.'
        }
      });
    }

    // Verify user exists in database (cached briefly in non-test environments)
    const user = await resolveSessionUser(decoded.id);

    if (!user) {
      res.clearCookie('slidesociety_session', CLEAR_COOKIE_OPTIONS);
      return res.status(401).json({
        success: false,
        error: {
          code: 'USER_NOT_FOUND',
          message: 'Account associated with this session no longer exists.'
        }
      });
    }

    req.user = user;
    next();
  } catch (err) {
    logger.error('Authentication middleware error:', err.message);
    return res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_AUTH_ERROR',
        message: 'An unexpected error occurred during session authentication.'
      }
    });
  }
}

/**
 * Optional customer authentication: sets req.user if a valid token is present,
 * but allows unauthenticated guest requests to proceed smoothly.
 */
export async function optionalAuthenticateCustomer(req, res, next) {
  try {
    let token = null;

    if (req.cookies && req.cookies.slidesociety_session) {
      token = req.cookies.slidesociety_session;
    } else if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      req.user = null;
      return next();
    }

    const decoded = verifySessionToken(token);
    if (!decoded || !decoded.id) {
      req.user = null;
      return next();
    }

    const user = await resolveSessionUser(decoded.id);

    req.user = user || null;
    next();
  } catch (err) {
    logger.warn('Optional authentication error, proceeding as guest:', err.message);
    req.user = null;
    next();
  }
}

/**
 * Role-Based Access Control Middleware
 */
export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication required.'
        }
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: allowedRoles.length === 1
            ? `Access denied. Requires [${allowedRoles[0]}] role.`
            : `Access denied. Requires one of [${allowedRoles.join(', ')}] role.`
        }
      });
    }

    next();
  };
}

/**
 * Optional Authentication (attaches user if session present, does not fail if anonymous)
 */
export async function optionalCustomer(req, res, next) {
  try {
    let token = null;
    if (req.cookies && req.cookies.slidesociety_session) {
      token = req.cookies.slidesociety_session;
    } else if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (token) {
      const decoded = verifySessionToken(token);
      if (decoded && decoded.id) {
        const user = await resolveSessionUser(decoded.id);
        if (user) req.user = user;
      }
    }
  } catch (err) {
    // Ignore and proceed as guest
  }
  next();
}

