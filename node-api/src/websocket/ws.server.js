const { WebSocketServer, WebSocket } = require('ws');
const crypto = require('crypto');

const MAX_BUFFERED_AMOUNT = 64 * 1024; // 64 KB ліміт буфера для захисту від повільних клієнтів
const MAX_DROPPED_MESSAGES = 10;       // Ліміт пропущених повідомлень перед розривом з'єднання

class WebSocketManager {
  constructor(httpServer) {
    this.wss = new WebSocketServer({ server: httpServer, path: '/ws' });
    this.clients = new Map(); // ws -> { clientId, connectedAt, state, isAlive, droppedMessages }

    this.setupListeners();
    this.startHeartbeat();
  }

  setupListeners() {
    this.wss.on('connection', (ws, req) => {
      // 1. Ідентифікація клієнта (з query ?clientId=... або генерація UUID)
      const url = new URL(req.url, 'http://localhost');
      const clientId = url.searchParams.get('clientId') || crypto.randomUUID();

      const clientMeta = {
        clientId,
        connectedAt: new Date().toISOString(),
        state: 'OPEN',
        isAlive: true,
        droppedMessages: 0
      };

      this.clients.set(ws, clientMeta);
      console.log('[WS] Connected: ' + clientId + ' (total: ' + this.clients.size + ')');

      ws.send(JSON.stringify({
        type: 'system',
        event: 'connected',
        clientId
      }));

      ws.on('pong', () => {
        clientMeta.isAlive = true;
      });

      // 2. Обмін повідомленнями та обробка невалідних даних
      ws.on('message', (rawData) => {
        let parsed;
        try {
          parsed = JSON.parse(rawData.toString());
        } catch (err) {
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Invalid JSON format'
          }));
          return;
        }

        if (!parsed.type || (parsed.type === 'message' && typeof parsed.text !== 'string')) {
          ws.send(JSON.stringify({
            type: 'error',
            message: 'Invalid message schema. Expected { type: "message", text: "..." }'
          }));
          return;
        }

        if (parsed.type === 'message') {
          this.broadcast({
            type: 'message',
            from: clientId,
            text: parsed.text,
            timestamp: new Date().toISOString()
          }, ws);
        }
      });

      // 3. Закриття з'єднання
      ws.on('close', () => {
        clientMeta.state = 'CLOSED';
        this.clients.delete(ws);
        console.log('[WS] Disconnected: ' + clientId + ' (total: ' + this.clients.size + ')');
      });

      ws.on('error', (err) => {
        console.error('[WS] Error for ' + clientId + ':', err.message);
        this.clients.delete(ws);
      });
    });
  }

  // Виявлення "мертвих" з'єднань (втрата клієнта)
  startHeartbeat() {
    this.heartbeatInterval = setInterval(() => {
      for (const [ws, meta] of this.clients.entries()) {
        if (!meta.isAlive) {
          console.log('[WS] Terminating unresponsive client: ' + meta.clientId);
          this.clients.delete(ws);
          ws.terminate();
          continue;
        }
        meta.isAlive = false;
        ws.ping();
      }
    }, 30000);
  }

  // Розсилка з механізмом захисту від Backpressure (Message Dropping + Termination)
  broadcast(payload, excludeWs = null) {
    const serialized = JSON.stringify(payload);

    for (const [ws, meta] of this.clients.entries()) {
      if (ws === excludeWs || ws.readyState !== WebSocket.OPEN) continue;

      // Перевірка буфера відправки (Backpressure у WebSocket)
      if (ws.bufferedAmount > MAX_BUFFERED_AMOUNT) {
        meta.droppedMessages++;
        console.warn('[WS Backpressure] Slow client ' + meta.clientId +
          ' | bufferedAmount: ' + ws.bufferedAmount + 'B | dropped: ' + meta.droppedMessages);

        if (meta.droppedMessages >= MAX_DROPPED_MESSAGES) {
          console.warn('[WS Backpressure] Terminating slow client: ' + meta.clientId);
          ws.close(1008, 'Backpressure limit exceeded');
          this.clients.delete(ws);
        }
        continue; // Пропускаємо повідомлення (Message Dropping)
      }

      ws.send(serialized);
    }
  }

  broadcastProgress(processed, total) {
    this.broadcast({
      type: 'progress',
      processed,
      total,
      percent: Number(((processed / total) * 100).toFixed(2))
    });
  }

  getActiveClients() {
    return Array.from(this.clients.values()).map(({ clientId, connectedAt, state, droppedMessages }) => ({
      clientId,
      connectedAt,
      state,
      droppedMessages
    }));
  }
}

module.exports = WebSocketManager;
