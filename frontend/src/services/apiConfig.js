// Base URL configuration for Railway remote backend or local Vite proxy
const RAW_API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

// Direct backend URL for WebSocket upgrades (/ws), which Vercel rewrites do not proxy
export const WS_BASE_URL = RAW_API_URL;

// On Vercel deployments, route REST /api calls same-origin via vercel.json rewrite
// so session cookies are first-party and never blocked by iOS Safari ITP.
const isVercelHost =
  typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');

export const API_BASE_URL = isVercelHost ? '' : RAW_API_URL;

export function resolveApiMediaUrl(url) {
  if (API_BASE_URL && typeof url === 'string' && url.startsWith('/api/')) {
    return `${API_BASE_URL}${url}`;
  }
  return url;
}
