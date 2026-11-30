import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { createTogetherSignalingGateway } from "../../src/server/togetherSignaling.js";

export const config = { maxDuration: 300 };

const server = createServer((_req, res) => {
  res.writeHead(426, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ ok: false, error: "WebSocket upgrade required." }));
});
const webSocketServer = new WebSocketServer({
  server,
  maxPayload: 16 * 1024,
  perMessageDeflate: false,
});

createTogetherSignalingGateway(webSocketServer);

export default server;
