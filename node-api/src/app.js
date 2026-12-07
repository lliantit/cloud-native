const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const http = require('http');
const express = require('express');
const createStreamRouter = require('./routes/stream.routes');
const createLab6Routes = require('./routes/lab6.routes');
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

app.use('/api/streams', createStreamRouter(() => wsManager));
app.use('/api', createLab6Routes(() => wsManager));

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
