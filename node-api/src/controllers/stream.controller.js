const path = require('path');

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
