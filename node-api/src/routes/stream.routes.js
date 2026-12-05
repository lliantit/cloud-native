const express = require('express');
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
