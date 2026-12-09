import { env } from '../config/env.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DEV_TUNNEL_SUFFIXES = [
  '.trycloudflare.com',
  '.vercel.app',
  '.up.railway.app',
  '.onrender.com',
  '.loca.lt'
];

export function getAllowedOrigins() {
  const configured = [env.CORS_ORIGIN, env.FRONTEND_URL]
    .filter(Boolean)
    .flatMap((val) => val.split(','))
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const devDefaults = process.env.NODE_ENV === 'production'
    ? []
    : [
        'http://localhost:5500',
        'http://127.0.0.1:5500',
        'http://localhost:5511',
        'http://127.0.0.1:5511',
        'http://localhost:5173'
      ];

  return Array.from(new Set([...configured, ...devDefaults]));
}

export function isOriginAllowed(origin, reqHost = null) {
  if (!origin || typeof origin !== 'string') return false;
  const normalized = origin.trim().replace(/\/+$/, '');

  // Same-origin match against request Host header (e.g. backend serving frontend/dist)
  if (reqHost) {
    try {
      const parsed = new URL(normalized);
      if (parsed.host === reqHost) return true;
    } catch {
      return false;
    }
  }

  const allowed = getAllowedOrigins();
  if (allowed.includes(normalized)) return true;

  // Tunnel / preview wildcard suffixes are allowed ONLY outside production
  if (process.env.NODE_ENV !== 'production') {
    return DEV_TUNNEL_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
  }

  return false;
}

function extractOriginFromReferer(referer) {
  if (!referer || typeof referer !== 'string') return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

/**
 * CSRF protection for cookie-authenticated state-changing requests.
 * Validates Origin (or Referer origin fallback) on unsafe HTTP methods whenever
 * a browser session cookie or browser Origin/Referer header is present.
 */
export function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  // Signed webhook endpoint uses HMAC signature verification instead of browser cookies
  if (req.originalUrl?.startsWith('/api/v1/payments/webhook')) {
    return next();
  }

  const hasSessionCookie = Boolean(req.cookies && req.cookies.slidesociety_session);
  const rawOrigin = req.headers.origin;
  const refererOrigin = extractOriginFromReferer(req.headers.referer);
  const candidateOrigin = rawOrigin || refererOrigin;

  // Non-cookie API/CLI calls (e.g. Bearer token or unauthenticated login/register without browser headers)
  if (!hasSessionCookie && !candidateOrigin) {
    return next();
  }

  const reqHost = req.headers.host || null;
  if (!candidateOrigin || !isOriginAllowed(candidateOrigin, reqHost)) {
    return res.status(403).json({
      success: false,
      error: {
        code: 'CSRF_ORIGIN_REJECTED',
        message: 'Cross-origin state-changing request blocked by CSRF policy.'
      }
    });
  }

  return next();
}
