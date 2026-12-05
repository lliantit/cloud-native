const fs = require('fs');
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
          }) + '\n';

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
          const lines = text.split('\n');
          totalLinesCount += lines.length - 1;

          const filtered = lines
            .filter(l => l.includes('"ERROR"'))
            .map(l => {
              errorLinesCount++;
              return l.toUpperCase();
            })
            .join('\n');

          if (filtered.length > 0) {
            this.push(filtered + '\n');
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
