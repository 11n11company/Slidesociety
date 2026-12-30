import crypto from 'node:crypto';
import { logger } from './logger.js';
import { invalidateDashboardOverviewCache } from '../services/admin.service.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const clients = new Set();

function encodeFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function sendText(socket, text) {
  if (!socket || socket.destroyed || !socket.writable) {
    clients.delete(socket);
    return;
  }
  try {
    socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8')));
  } catch {
    clients.delete(socket);
  }
}

/**
 * Broadcasts a real-time event to all connected WebSocket clients.
 * Safe no-op when no clients are connected.
 */
export function broadcastRealtime(type, payload = {}) {
  if (clients.size === 0) return;
  const message = JSON.stringify({ type, payload, ts: Date.now() });
  for (const socket of clients) {
    sendText(socket, message);
  }
}

/**
 * Attaches an RFC 6455 WebSocket server on `/ws` to an existing Node HTTP server.
 */
export function attachWebSocketServer(server) {
  if (!server) return;

  server.on('upgrade', (req, socket) => {
    const reqUrl = (req.url || '').split('?')[0];
    if (reqUrl !== '/ws') {
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n'
      ].join('\r\n')
    );

    socket.setNoDelay(true);
    clients.add(socket);

    sendText(socket, JSON.stringify({ type: 'connected', ts: Date.now() }));

    socket.on('data', (buf) => {
      if (!buf || buf.length < 2) return;
      const opcode = buf[0] & 0x0f;
      if (opcode === 0x8) {
        // Close frame
        try {
          socket.end(encodeFrame(0x8, Buffer.alloc(0)));
        } catch {}
        clients.delete(socket);
      } else if (opcode === 0x9) {
        // Ping -> Pong
        try {
          socket.write(encodeFrame(0xA, Buffer.alloc(0)));
        } catch {
          clients.delete(socket);
        }
      }
    });

    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
  });

  // Keep connections alive across reverse proxies (Railway/Cloudflare)
  const heartbeat = setInterval(() => {
    const ping = encodeFrame(0x9, Buffer.alloc(0));
    for (const socket of clients) {
      if (socket.destroyed || !socket.writable) {
        clients.delete(socket);
        continue;
      }
      try {
        socket.write(ping);
      } catch {
        clients.delete(socket);
      }
    }
  }, 25000);
  heartbeat.unref();

  logger.info('WebSocket realtime hub attached at /ws');
}

export function getRealtimeClientCount() {
  return clients.size;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Express middleware that broadcasts WebSocket events after successful state-changing API calls.
 */
export function realtimeMutationMiddleware(req, res, next) {
  if (!MUTATION_METHODS.has(req.method)) return next();

  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return;
    if (res.locals && res.locals.skipRealtimeBroadcast) return;
    const url = req.originalUrl || '';

    if (url.startsWith('/api/v1/admin/products') || url.startsWith('/api/v1/admin/inventory')) {
      invalidateDashboardOverviewCache();
      broadcastRealtime('products:updated', { path: url });
    } else if (url.startsWith('/api/v1/orders') || url.startsWith('/api/v1/payments')) {
      invalidateDashboardOverviewCache();
      broadcastRealtime('orders:updated', { path: url });
      broadcastRealtime('products:updated', { path: url });
    } else if (url.startsWith('/api/v1/admin/orders')) {
      invalidateDashboardOverviewCache();
      broadcastRealtime('orders:updated', { path: url });
      if (url.includes('/status') || url.includes('/fare-and-items') || url.includes('/payment')) {
        broadcastRealtime('products:updated', { path: url });
      }
    } else if (url.startsWith('/api/v1/admin/shipments')) {
      invalidateDashboardOverviewCache();
      broadcastRealtime('orders:updated', { path: url });
    } else if (url.startsWith('/api/v1/reviews') || url.startsWith('/api/v1/admin/reviews') || /^\/api\/v1\/products\/[^/]+\/reviews/.test(url)) {
      broadcastRealtime('reviews:updated', { path: url });
    } else if (url.startsWith('/api/v1/auth') || url.startsWith('/api/v1/admin/customers')) {
      invalidateDashboardOverviewCache();
      broadcastRealtime('customers:updated', { path: url });
    }
  });

  next();
}
