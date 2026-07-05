import { Server } from "socket.io";

let _io = null;

export function attachWebsocket(server) {
  _io = new Server(server);
  _io.on("connection", (socket) => {
    socket.on("joinRoom", (room) => socket.join(room));
    socket.on("leaveRoom", (room) => socket.leave(room));
  });
  return _io;
}

export function getIo() {
  return _io;
}
