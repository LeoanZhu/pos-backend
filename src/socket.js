import { Server } from 'socket.io';

let io;

export function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: '*' },
  });

  io.on('connection', (socket) => {
    socket.on('join-restaurant', (restaurantId) => {
      socket.join(restaurantId);
      console.log(`Socket joined room: ${restaurantId}`);
    });
  });

  return io;
}

export function emitOrderUpdate(restaurantId, order, clientSentAt) {
  if (io) {
    io.to(restaurantId).emit('order:updated', { ...order, _emittedAt: clientSentAt || Date.now() });
  }
}