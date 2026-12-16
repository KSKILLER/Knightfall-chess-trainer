import { access, constants } from "node:fs/promises";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { resolveEngineOverride, resolveEnginePath } from "./resources.js";

function explainStartupFailure(error) {
  const detail = error?.message || String(error);
  return new Error(
    `Stockfish failed to start or respond to UCI. The bundled build may not support this CPU. Choose a compatible Stockfish .exe in Game Settings. Details: ${detail}`,
  );
}

export class StockfishEngine {
  constructor(
    executablePath =
      resolveEngineOverride(process.env.STOCKFISH_PATH) ?? resolveEnginePath(),
  ) {
    this.executablePath = executablePath;
    this.child = null;
    this.outputBuffer = "";
    this.waiters = new Set();
    this.activeSearch = null;
    this.startPromise = null;
    this.controlQueue = Promise.resolve();
    this.generation = 0;
  }

  async start() {
    if (this.child && this.child.exitCode === null) return;
    if (this.startPromise) return this.startPromise;

    this.startPromise = this.startProcess();
    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  async startProcess() {
    try {
      await access(this.executablePath, constants.F_OK);
    } catch {
      throw new Error(
        `Stockfish executable not found at "${this.executablePath}". Include the bundled Stockfish 19 executable, set STOCKFISH_PATH, or choose a compatible .exe in Game Settings.`,
      );
    }

    let child;
    try {
      child = spawn(this.executablePath, [], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      throw explainStartupFailure(error);
    }
    this.child = child;
    this.outputBuffer = "";

    child.stdin.on("error", (error) => this.handleProcessFailure(error, child));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.readOutput(chunk, child));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      const message = chunk.trim();
      if (message) console.error(`[stockfish] ${message}`);
    });
    child.on("error", (error) => this.handleProcessFailure(error, child));
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.activeSearch?.reject(
        new Error(`Stockfish exited unexpectedly (code ${code ?? "none"}, signal ${signal ?? "none"}).`),
      );
      this.activeSearch = null;
      this.rejectWaiters(new Error("Stockfish process exited."));
    });

    try {
      await this.sendAndWait("uci", (line) => line === "uciok", 10000, "UCI handshake");
      await this.sendAndWait("isready", (line) => line === "readyok", 10000, "ready check");
    } catch (error) {
      await this.terminate(error);
      throw explainStartupFailure(error);
    }
  }

  readOutput(chunk, child) {
    if (this.child !== child) return;
    this.outputBuffer += chunk;
    const lines = this.outputBuffer.split(/\r?\n/);
    this.outputBuffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      for (const waiter of this.waiters) {
        if (waiter.matches(line)) {
          this.waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve(line);
          break;
        }
      }

      const bestMove = line.match(/^bestmove\s+(\S+)(?:\s+ponder\s+(\S+))?/);
      if (bestMove && this.activeSearch) {
        const search = this.activeSearch;
        this.activeSearch = null;
        clearTimeout(search.timer);
        search.resolve({ bestmove: bestMove[1], ponder: bestMove[2] ?? null });
      }
    }
  }

  sendAndWait(command, matches, timeoutMs, label) {
    const promise = new Promise((resolve, reject) => {
      const waiter = {
        matches,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          reject(new Error(`Timed out waiting for ${label}.`));
        }, timeoutMs),
      };
      this.waiters.add(waiter);
      try {
        this.write(command);
      } catch (error) {
        this.waiters.delete(waiter);
        clearTimeout(waiter.timer);
        reject(error);
      }
    });
    return promise;
  }

  write(command) {
    if (!this.child || this.child.exitCode !== null) {
      throw new Error("Stockfish process is not running.");
    }
    this.child.stdin.write(`${command}\n`);
  }

  rejectWaiters(error) {
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.waiters.clear();
  }

  handleProcessFailure(error, child) {
    if (this.child !== child) return;
    const startupError = explainStartupFailure(error);
    this.activeSearch?.reject(startupError);
    this.activeSearch = null;
    this.rejectWaiters(startupError);
  }

  async stopActiveSearch() {
    const active = this.activeSearch;
    if (!active) return;

    try {
      this.write("stop");
      await Promise.race([
        active.promise,
        delay(2500).then(() => {
          throw new Error("Stockfish did not stop its search in time.");
        }),
      ]);
    } catch (error) {
      if (this.activeSearch === active) await this.terminate(error);
    }
  }

  async terminate(reason = new Error("Stockfish process was stopped.")) {
    const child = this.child;
    if (!child) return;

    this.activeSearch?.reject(reason);
    this.activeSearch = null;
    this.rejectWaiters(reason);
    this.child = null;
    this.startPromise = null;
    child.kill();
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), delay(1000)]);
  }

  enqueue(operation) {
    const result = this.controlQueue.then(operation);
    this.controlQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  search({ fen, level, depth, movetime }) {
    const generation = ++this.generation;
    return this.enqueue(async () => {
      await this.start();
      await this.stopActiveSearch();
      if (generation !== this.generation) return null;

      const skillLevel = Math.round(((level - 1) / 19) * 20);
      this.write(`setoption name Skill Level value ${skillLevel}`);
      await this.sendAndWait("isready", (line) => line === "readyok", 10000, "ready check");
      if (generation !== this.generation) return null;

      this.write(`position fen ${fen}`);
      let resolveSearch;
      let rejectSearch;
      const promise = new Promise((resolve, reject) => {
        resolveSearch = resolve;
        rejectSearch = reject;
      });
      const search = {
        resolve: resolveSearch,
        reject: rejectSearch,
        promise,
        timer: setTimeout(() => {
          if (this.activeSearch !== search) return;
          this.activeSearch = null;
          rejectSearch(new Error("Stockfish search timed out."));
          void this.terminate(new Error("Stockfish search timed out."));
        }, Math.max(30000, movetime * 10)),
      };
      this.activeSearch = search;
      this.write(`go depth ${depth} movetime ${movetime}`);
      return { promise };
    }).then((result) => (result ? result.promise : null));
  }

  stopSearch() {
    this.generation += 1;
    return this.enqueue(() => this.stopActiveSearch());
  }

  async shutdown() {
    this.generation += 1;
    await this.enqueue(async () => {
      await this.stopActiveSearch();
      if (!this.child) return;
      try {
        this.write("quit");
      } catch {
        await this.terminate();
        return;
      }
      const child = this.child;
      await Promise.race([new Promise((resolve) => child.once("exit", resolve)), delay(1000)]);
      if (this.child === child) await this.terminate();
    });
  }
}

export function searchSettings(level) {
  return {
    depth: 4 + level,
    movetime: 100 + level * 110,
  };
}
