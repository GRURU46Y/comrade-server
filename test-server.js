// comrade-server/test-server.js
const http = require('http');
const { Server } = require("socket.io");

const server = http.createServer();
const io = new Server(server, {
  cors: {
    origin: "*", // Allow all connections for this test
  }
});

io.on('connection', (socket) => {
  // This is the message we are looking for!
  console.log('✅ SUCCESS! A client connected via WebSocket.');

  socket.on('test-event', (data) => {
    console.log('Received test event with data:', data);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected.');
  });
});

server.listen(3000, () => {
  console.log('Test server running on port 3000. Waiting for connection...');
});