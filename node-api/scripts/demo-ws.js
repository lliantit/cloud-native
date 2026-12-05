const WebSocket = require('ws');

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
