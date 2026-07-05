import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { attachWebsocket, getIo } from "../core/websocket.js";

test("attachWebsocket renvoie une instance io exposée par getIo", () => {
  const server = createServer();
  const io = attachWebsocket(server);
  assert.equal(typeof io.on, "function");
  assert.equal(typeof io.emit, "function");
  assert.equal(getIo(), io);
  io.close();
});
