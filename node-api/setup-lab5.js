const fs = require('fs');
const path = require('path');

const dirs = [
    'src/websocket',
    'scripts',
    'data'
];

dirs.forEach(dir => {
    fs.mkdirSync(path.join(__dirname, dir), { recursive: true });
});

const files = {
    // 1. Stream Processing Service (Readable, Transform, Writable, pipe, Backpressure)
    'src/services/stream.service.js': `const fs = require('fs');
const { Transform, Writable } = require('stream');

class StreamService {
  // Генерація великого файлу (за замовчуванням 120 MB) без завантаження в RAM
  async generateLargeFile(filePath, sizeMB = 120) {
    return new Promise((resolve, reject) => {
      const targetBytes = sizeMB * 1024 * 1024;
      const writeStream = fs.createWriteStream(filePath, { highWaterMark: 64 * 1024 });
      let written = 0;
      let lineNum = 1;

      const writeChunk = () => {
        let ok = true;
        while (written < targetBytes && ok) {
          const line = JSON.stringify({
            id: lineNum++,
            timestamp: Date.now(),
            level: lineNum % 5 === 0 ? 'ERROR' : 'INFO',
            message: 'Cloud-native streaming log record payload for backpressure testing'
          }) + '\\n';

          written += Buffer.byteLength(line);
          if (written >= targetBytes) {
            writeStream.end(line);
          } else {
            ok = writeStream.write(line);
          }
        }
        if (written < targetBytes) {
          // Чекаємо подію drain (Backpressure при генерації)
          writeStream.once('drain', writeChunk);
        }
      };

      writeStream.on('finish', () => resolve({ filePath, sizeBytes: written, lines: lineNum - 1 }));
      writeStream.on('error', reject);
      writeChunk();
    });
  }

  // Потокова обробка: Readable -> Transform -> Writable через pipe() + прогрес для WebSocket
  async processFileStream(inputPath, outputPath, highWaterMark = 64 * 1024, onProgress = null) {
    return new Promise((resolve, reject) => {
      if (!fs.existsSync(inputPath)) {
        return reject(new Error('input_file_not_found'));
      }

      const stats = fs.statSync(inputPath);
      const totalBytes = stats.size;
      let processedBytes = 0;
      let errorLinesCount = 0;
      let totalLinesCount = 0;
      let lastReportTime = 0;
      const startTime = Date.now();

      const readable = fs.createReadStream(inputPath, { highWaterMark });
      const writable = fs.createWriteStream(outputPath, { highWaterMark });

      // Transform Stream: фільтрує ERROR-рядки, переводить у верхній регістр та рахує статистику
      const transform = new Transform({
        highWaterMark,
        transform(chunk, encoding, callback) {
          processedBytes += chunk.length;
          const text = chunk.toString('utf8');
          const lines = text.split('\\n');
          totalLinesCount += lines.length - 1;

          const filtered = lines
            .filter(l => l.includes('"ERROR"'))
            .map(l => {
              errorLinesCount++;
              return l.toUpperCase();
            })
            .join('\\n');

          if (filtered.length > 0) {
            this.push(filtered + '\\n');
          }

          // Надсилаємо прогрес (не частіше ніж раз на 100мс, щоб не перевантажити event loop)
          const now = Date.now();
          if (onProgress && (now - lastReportTime >= 100 || processedBytes >= totalBytes)) {
            lastReportTime = now;
            onProgress(processedBytes, totalBytes);
          }

          callback();
        }
      });

      readable.on('error', reject);
      transform.on('error', reject);
      writable.on('error', reject);

      writable.on('finish', () => {
        resolve({
          inputPath,
          outputPath,
          highWaterMark,
          totalBytes,
          totalLinesCount,
          errorLinesCount,
          durationMs: Date.now() - startTime
        });
      });

      // Зв'язування через pipe() (автоматичний Backpressure)
      readable.pipe(transform).pipe(writable);
    });
  }

  // Порівняння Backpressure: Сценарій A (без контролю) vs Сценарій B (з Backpressure)
  async runBackpressureBenchmark(inputPath) {
    if (!fs.existsSync(inputPath)) {
      throw new Error('input_file_not_found');
    }

    // Обмежуємося першими ~15 MB файлу для швидкого наочного тесту
    const limitBytes = 15 * 1024 * 1024;

    const runScenarioA = () => new Promise((resolve, reject) => {
      const start = Date.now();
      let peakHeapMB = 0;
      let pendingWrites = 0;
      let maxQueue = 0;
      let readEnded = false;

      const readable = fs.createReadStream(inputPath, { highWaterMark: 64 * 1024, end: limitBytes });

      readable.on('data', (chunk) => {
        pendingWrites++;
        if (pendingWrites > maxQueue) maxQueue = pendingWrites;
        const heap = process.memoryUsage().heapUsed / 1024 / 1024;
        if (heap > peakHeapMB) peakHeapMB = heap;

        // Імітація повільного споживача БЕЗ pause/resume (дані накопичуються в пам'яті)
        setTimeout(() => {
          pendingWrites--;
          if (readEnded && pendingWrites === 0) {
            resolve({
              scenario: 'A (No Backpressure)',
              durationMs: Date.now() - start,
              peakHeapMB: Number(peakHeapMB.toFixed(2)),
              maxPendingChunksInMemory: maxQueue
            });
          }
        }, 5);
      });

      readable.on('end', () => {
        readEnded = true;
        if (pendingWrites === 0) {
          resolve({
            scenario: 'A (No Backpressure)',
            durationMs: Date.now() - start,
            peakHeapMB: Number(peakHeapMB.toFixed(2)),
            maxPendingChunksInMemory: maxQueue
          });
        }
      });
      readable.on('error', reject);
    });

    const runScenarioB = () => new Promise((resolve, reject) => {
      const start = Date.now();
      let peakHeapMB = 0;
      let activeChunks = 0;
      let maxQueue = 0;

      const readable = fs.createReadStream(inputPath, { highWaterMark: 64 * 1024, end: limitBytes });

      // Повільний Writable з коректним Backpressure через pipe()
      const slowWritable = new Writable({
        highWaterMark: 64 * 1024,
        write(chunk, encoding, callback) {
          activeChunks++;
          if (activeChunks > maxQueue) maxQueue = activeChunks;
          const heap = process.memoryUsage().heapUsed / 1024 / 1024;
          if (heap > peakHeapMB) peakHeapMB = heap;

          setTimeout(() => {
            activeChunks--;
            callback(); // Сигналізує потоку, що можна приймати наступний chunk
          }, 5);
        }
      });

      slowWritable.on('finish', () => {
        resolve({
          scenario: 'B (With Backpressure)',
          durationMs: Date.now() - start,
          peakHeapMB: Number(peakHeapMB.toFixed(2)),
          maxPendingChunksInMemory: maxQueue
        });
      });

      readable.on('error', reject);
      slowWritable.on('error', reject);
      readable.pipe(slowWritable);
    });

    const resultA = await runScenarioA();
    const resultB = await runScenarioB();

    return [resultA, resultB];
  }
}

module.exports = StreamService;
`,

    // 2. WebSocket Server Module (Lifecycle, Broadcast, Backpressure protection)
    'src/websocket/ws.server.js': `const { WebSocketServer, WebSocket } = require('ws');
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
`,

    // 3. Stream & WebSocket Controller
    'src/controllers/stream.controller.js': `const path = require('path');

class StreamController {
  constructor(streamService, getWsManager) {
    this.streamService = streamService;
    this.getWsManager = getWsManager;
    this.inputFile = path.join(__dirname, '../../data/large-input.jsonl');
    this.outputFile = path.join(__dirname, '../../data/processed-output.jsonl');
  }

  async generate(req, res, next) {
    try {
      const sizeMB = Number(req.body?.sizeMB) || 120;
      const result = await this.streamService.generateLargeFile(this.inputFile, sizeMB);
      res.status(201).json({ status: 'generated', ...result });
    } catch (err) {
      next(err);
    }
  }

  async process(req, res, next) {
    try {
      const highWaterMark = Number(req.body?.highWaterMark) || 64 * 1024;
      const wsManager = this.getWsManager();

      const result = await this.streamService.processFileStream(
        this.inputFile,
        this.outputFile,
        highWaterMark,
        (processed, total) => {
          if (wsManager) {
            wsManager.broadcastProgress(processed, total);
          }
        }
      );

      res.json({ status: 'completed', ...result });
    } catch (err) {
      if (err.message === 'input_file_not_found') {
        return res.status(404).json({ error: 'not_found', message: 'Generate input file first via POST /api/streams/generate' });
      }
      next(err);
    }
  }

  async backpressureTest(req, res, next) {
    try {
      const results = await this.streamService.runBackpressureBenchmark(this.inputFile);
      res.json({ comparison: results });
    } catch (err) {
      if (err.message === 'input_file_not_found') {
        return res.status(404).json({ error: 'not_found', message: 'Generate input file first via POST /api/streams/generate' });
      }
      next(err);
    }
  }

  getClients(req, res) {
    const wsManager = this.getWsManager();
    res.json({ clients: wsManager ? wsManager.getActiveClients() : [] });
  }
}

module.exports = StreamController;
`,

    // 4. Stream Routes
    'src/routes/stream.routes.js': `const express = require('express');
const StreamService = require('../services/stream.service');
const StreamController = require('../controllers/stream.controller');

function createStreamRouter(getWsManager) {
  const router = express.Router();
  const streamService = new StreamService();
  const controller = new StreamController(streamService, getWsManager);

  router.post('/generate', (req, res, next) => controller.generate(req, res, next));
  router.post('/process', (req, res, next) => controller.process(req, res, next));
  router.get('/backpressure-test', (req, res, next) => controller.backpressureTest(req, res, next));
  router.get('/clients', (req, res) => controller.getClients(req, res));

  return router;
}

module.exports = createStreamRouter;
`,

    // 5. Оновлений src/app.js (сумісний із тестами Лаб 4 + WebSocket та Streams)
    'src/app.js': `const http = require('http');
const express = require('express');
const userRoutes = require('./routes/user.routes');
const createStreamRouter = require('./routes/stream.routes');
const logger = require('./middleware/logger');
const errorHandler = require('./middleware/error-handler');
const WebSocketManager = require('./websocket/ws.server');

const app = express();
let wsManager = null;

app.use(express.json());
app.use(logger);

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

app.use('/api/users', userRoutes);
app.use('/api/streams', createStreamRouter(() => wsManager));

app.use(errorHandler);

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  const server = http.createServer(app);
  wsManager = new WebSocketManager(server);

  server.listen(PORT, () => {
    console.log('Node.js HTTP + WebSocket server is running on port ' + PORT);
    console.log('WebSocket endpoint: ws://localhost:' + PORT + '/ws');
  });
}

module.exports = app;
`,

    // 6. Демо-скрипт для перевірки WebSockets (чат + прогрес + невалідний JSON)
    'scripts/demo-ws.js': `const WebSocket = require('ws');

const ws1 = new WebSocket('ws://localhost:3000/ws?clientId=fast-client-1');
const ws2 = new WebSocket('ws://localhost:3000/ws?clientId=fast-client-2');

ws1.on('open', () => {
  console.log('[Client 1] Connected');
  // Надсилаємо валідне повідомлення
  ws1.send(JSON.stringify({ type: 'message', text: 'Hello from Client 1!' }));
  // Надсилаємо невалідний JSON для перевірки обробки помилок
  ws1.send('not-a-json');
});

ws1.on('message', (data) => {
  console.log('[Client 1 received]:', data.toString());
});

ws2.on('message', (data) => {
  console.log('[Client 2 received]:', data.toString());
});
`
};

Object.entries(files).forEach(([filePath, content]) => {
    const fullPath = path.join(__dirname, filePath);
    fs.writeFileSync(fullPath, content, 'utf8');
    console.log('Created/Updated:', filePath);
});

console.log('\\nLab 5 patch applied successfully!');