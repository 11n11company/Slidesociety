import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { attachWebSocketServer, broadcastRealtime, getRealtimeClientCount } from '../src/utils/realtime.js';

test('WebSocket /ws: connects, receives connected greeting, and broadcasts realtime events', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.end('ok');
  });

  attachWebSocketServer(server);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const received = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket timeout')), 4000);
    ws.addEventListener('message', (event) => {
      const parsed = JSON.parse(event.data);
      received.push(parsed);
      if (parsed.type === 'connected') {
        broadcastRealtime('products:updated', { productId: 'test-prod-1' });
      } else if (parsed.type === 'products:updated') {
        clearTimeout(timer);
        resolve();
      }
    });
    ws.addEventListener('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  assert.equal(received[0].type, 'connected');
  assert.equal(received[1].type, 'products:updated');
  assert.equal(received[1].payload.productId, 'test-prod-1');
  assert.ok(getRealtimeClientCount() >= 1);

  ws.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await new Promise((resolve) => server.close(resolve));
});
