import "dotenv/config";
import express from "express";
import { Chess } from "chess.js";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { WebSocket, WebSocketServer } from "ws";
import { searchSettings, StockfishEngine } from "./engine.js";

const port = Number.parseInt(process.env.PORT || "3001", 10);
const engine = new StockfishEngine();
const app = express();
const server = createServer(app);
const sockets = new WebSocketServer({ noServer: true });
const allowedOrigins = new Set([
  "http://127.0.0.1:5173",
  "http://localhost:5173",
]);

app.get("/health", (_request, response) => {
  response.json({
    ok: true,
    engineConfigured: existsSync(engine.executablePath),
  });
});

server.on("upgrade", (request, socket, head) => {
  const origin = request.headers.origin;
  const pathname = new URL(request.url, `http://${request.headers.host}`).pathname;
  if (!allowedOrigins.has(origin) || pathname !== "/ws") {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(request, socket, head, (webSocket) => {
    sockets.emit("connection", webSocket, request);
  });
});

sockets.on("connection", (socket) => {
  let latestRequestId = null;

  socket.on("message", async (rawMessage) => {
    let message;
    try {
      message = JSON.parse(rawMessage.toString());
    } catch {
      send(socket, { type: "error", message: "Invalid JSON request." });
      return;
    }

    if (message.type === "cancel") {
      latestRequestId = null;
      await engine.stopSearch();
      return;
    }

    if (message.type !== "search") {
      send(socket, { type: "error", message: "Unsupported request type." });
      return;
    }

    const { fen, level, requestId } = message;
    if (
      typeof fen !== "string" ||
      fen.length > 200 ||
      /[\r\n]/.test(fen) ||
      typeof requestId !== "number"
    ) {
      send(socket, { type: "error", requestId, message: "Invalid search request." });
      return;
    }
    try {
      new Chess(fen);
    } catch {
      send(socket, { type: "error", requestId, message: "Invalid FEN position." });
      return;
    }
    if (!Number.isInteger(level) || level < 1 || level > 20) {
      send(socket, { type: "error", requestId, message: "Bot level must be an integer from 1 to 20." });
      return;
    }

    latestRequestId = requestId;
    const settings = searchSettings(level);
    try {
      const result = await engine.search({ fen, level, ...settings });
      if (result && socket.readyState === WebSocket.OPEN && latestRequestId === requestId) {
        send(socket, { type: "bestmove", requestId, move: result.bestmove });
      }
    } catch (error) {
      if (socket.readyState === WebSocket.OPEN && latestRequestId === requestId) {
        send(socket, { type: "error", requestId, message: error.message });
      }
    }
  });

  socket.on("close", () => {
    if (latestRequestId !== null) void engine.stopSearch();
  });
});

function send(socket, data) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
}

server.listen(port, "127.0.0.1", () => {
  console.log(`Stockfish bridge listening at http://127.0.0.1:${port}`);
  console.log(`Engine path: ${engine.executablePath}`);
});

async function shutdown() {
  for (const socket of sockets.clients) socket.terminate();
  await engine.shutdown();
  server.close(() => process.exit(0));
  const timeout = setTimeout(() => process.exit(1), 2000);
  timeout.unref();
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
