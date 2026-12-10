import { WS_BASE_URL } from './apiConfig';

let ws = null;
let reconnectTimer = null;
let backoffMs = 2000;
let stopped = false;

function getWebSocketUrl() {
  if (WS_BASE_URL) {
    const wsBase = WS_BASE_URL.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    return `${wsBase}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

function handleMessage(raw) {
  try {
    const msg = JSON.parse(raw);
    if (!msg || !msg.type) return;
    if (msg.type === 'products:updated') {
      window.dispatchEvent(new CustomEvent('slidesociety:products-updated', { detail: msg.payload }));
    } else if (msg.type === 'orders:updated') {
      window.dispatchEvent(new CustomEvent('slidesociety:orders-updated', { detail: msg.payload }));
    } else if (msg.type === 'reviews:updated') {
      window.dispatchEvent(new CustomEvent('slidesociety:reviews-updated', { detail: msg.payload }));
    } else if (msg.type === 'customers:updated') {
      window.dispatchEvent(new CustomEvent('slidesociety:customers-updated', { detail: msg.payload }));
    }
  } catch {
    // Ignore malformed frames
  }
}

function connect() {
  if (stopped || typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  try {
    ws = new WebSocket(getWebSocketUrl());
  } catch {
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    backoffMs = 2000;
  };

  ws.onmessage = (event) => {
    if (typeof event.data === 'string') {
      handleMessage(event.data);
    }
  };

  ws.onclose = () => {
    ws = null;
    if (!stopped) scheduleReconnect();
  };

  ws.onerror = () => {
    try {
      ws?.close();
    } catch {}
  };
}

function scheduleReconnect() {
  if (stopped || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    backoffMs = Math.min(backoffMs * 1.5, 15000);
    connect();
  }, backoffMs);
}

export function initRealtimeClient() {
  stopped = false;
  connect();
  return () => {
    stopped = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    try {
      ws?.close();
    } catch {}
    ws = null;
  };
}
