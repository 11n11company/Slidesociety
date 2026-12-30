import { WS_BASE_URL } from './apiConfig';

let ws = null;
let reconnectTimer = null;
let backoffMs = 2000;
let stopped = false;
let subscriberCount = 0;

const EVENT_MAP = {
  'products:updated': 'slidesociety:products-updated',
  'orders:updated': 'slidesociety:orders-updated',
  'reviews:updated': 'slidesociety:reviews-updated',
  'customers:updated': 'slidesociety:customers-updated'
};

const pendingTimers = new Map();
const pendingPayloads = new Map();

function dispatchCoalesced(eventName, payload) {
  pendingPayloads.set(eventName, payload);
  if (pendingTimers.has(eventName)) return;

  const timer = setTimeout(() => {
    pendingTimers.delete(eventName);
    const detail = pendingPayloads.get(eventName);
    pendingPayloads.delete(eventName);
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  }, 250);
  pendingTimers.set(eventName, timer);
}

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
    const eventName = EVENT_MAP[msg.type];
    if (eventName) {
      dispatchCoalesced(eventName, msg.payload);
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
    if (!stopped && subscriberCount > 0) scheduleReconnect();
  };

  ws.onerror = () => {
    try {
      ws?.close();
    } catch {}
  };
}

function scheduleReconnect() {
  if (stopped || reconnectTimer || subscriberCount <= 0) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    backoffMs = Math.min(backoffMs * 1.5, 15000);
    connect();
  }, backoffMs);
}

export function initRealtimeClient() {
  subscriberCount += 1;
  stopped = false;
  connect();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount > 0) return;

    stopped = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    for (const timer of pendingTimers.values()) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
    pendingPayloads.clear();
    try {
      ws?.close();
    } catch {}
    ws = null;
  };
}
