import { app, BrowserWindow, dialog, ipcMain, Menu } from "electron";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import { searchSettings, StockfishEngine } from "../server/engine.js";
import {
  PROJECT_ROOT,
  resolveEngineOverride,
  resolveEnginePath,
  resolvePuzzleDatasetPath,
} from "../server/resources.js";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

let mainWindow;
let engine;
let enginePath;
let isQuitting = false;

function getBundledEnginePath() {
  const candidate = resolveEnginePath({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    projectRoot: PROJECT_ROOT,
  });
  return existsSync(candidate) ? candidate : null;
}

async function migrateLegacyUserData() {
  const userDataPath = app.getPath("userData");
  const appDataPath = app.getPath("appData");
  const legacyNames = ["Nightfall Chess", "local-stockfish-chess"];

  for (const legacyName of legacyNames) {
    const legacyPath = path.join(appDataPath, legacyName);
    if (
      path.resolve(legacyPath).toLowerCase() === path.resolve(userDataPath).toLowerCase() ||
      !existsSync(legacyPath)
    ) {
      continue;
    }

    try {
      await mkdir(userDataPath, { recursive: true });
      await cp(legacyPath, userDataPath, {
        recursive: true,
        force: false,
        errorOnExist: false,
      });
      console.info(`Migrated Knightfall Chess Trainer settings from ${legacyPath}.`);
    } catch (error) {
      console.error(`Could not migrate settings from ${legacyPath}:`, error);
    }
    return;
  }
}

async function getSavedEnginePath() {
  const configPath = path.join(app.getPath("userData"), "config.json");
  try {
    const config = JSON.parse(await readFile(configPath, "utf8"));
    return typeof config.stockfishPath === "string" ? config.stockfishPath : null;
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("Could not read the saved engine path:", error);
    }
    return null;
  }
}

async function saveEnginePath(selectedPath) {
  const configDirectory = app.getPath("userData");
  await mkdir(configDirectory, { recursive: true });
  await writeFile(
    path.join(configDirectory, "config.json"),
    JSON.stringify({ stockfishPath: selectedPath }, null, 2),
    "utf8",
  );
}

async function configureEngine(preferredPath) {
  await engine?.shutdown();
  const savedPath = resolveEngineOverride(preferredPath, PROJECT_ROOT);
  const environmentPath = resolveEngineOverride(process.env.STOCKFISH_PATH, PROJECT_ROOT);
  const bundledPath = resolveEnginePath({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    projectRoot: PROJECT_ROOT,
  });
  const candidates = [savedPath, environmentPath, bundledPath].filter(Boolean);
  enginePath = candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
  engine = new StockfishEngine(enginePath);
}

function getEngineStatus() {
  return {
    available: existsSync(enginePath),
    path: enginePath,
    bundled: enginePath === getBundledEnginePath(),
  };
}

function registerIpcHandlers() {
  ipcMain.handle("stockfish:status", () => getEngineStatus());

  ipcMain.handle("puzzles:load", async () => {
    const datasetPath = resolvePuzzleDatasetPath({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      projectRoot: PROJECT_ROOT,
    });
    const contents = await readFile(datasetPath, "utf8");
    let puzzles;
    try {
      puzzles = JSON.parse(contents);
    } catch (error) {
      throw new Error(`The offline puzzle dataset is invalid: ${error.message}`);
    }
    if (!Array.isArray(puzzles)) {
      throw new Error("The offline puzzle dataset must contain a JSON array.");
    }
    return puzzles;
  });

  ipcMain.handle("stockfish:search", async (_event, request) => {
    if (
      !request ||
      typeof request.fen !== "string" ||
      request.fen.length > 200 ||
      /[\r\n]/.test(request.fen) ||
      !Number.isInteger(request.level) ||
      request.level < 1 ||
      request.level > 20
    ) {
      throw new Error("Invalid engine search request.");
    }

    try {
      new Chess(request.fen);
    } catch {
      throw new Error("Invalid FEN position.");
    }

    const result = await engine.search({
      fen: request.fen,
      level: request.level,
      ...searchSettings(request.level),
    });
    return result ? { move: result.bestmove } : null;
  });

  ipcMain.handle("stockfish:cancel", () => engine.stopSearch());

  ipcMain.handle("stockfish:choose-engine", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Choose Stockfish engine",
      properties: ["openFile"],
      filters: [{ name: "Stockfish executable", extensions: ["exe"] }],
    });
    if (result.canceled || !result.filePaths[0]) return getEngineStatus();

    const selectedPath = result.filePaths[0];
    await configureEngine(selectedPath);
    await saveEnginePath(selectedPath);
    return getEngineStatus();
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 360,
    minHeight: 600,
    backgroundColor: "#111827",
    title: "Knightfall Chess Trainer",
    show: false,
    autoHideMenuBar: true,
    icon: path.join(currentDirectory, "..", "build", "icon.ico"),
    webPreferences: {
      preload: path.join(currentDirectory, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  await mainWindow.loadFile(path.join(currentDirectory, "..", "dist", "index.html"));
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  if (app.isPackaged) Menu.setApplicationMenu(null);
  await migrateLegacyUserData();
  const savedPath = await getSavedEnginePath();
  await configureEngine(savedPath);
  registerIpcHandlers();
  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
}).catch((error) => {
  console.error("Could not start Knightfall Chess Trainer:", error);
  dialog.showErrorBox(
    "Knightfall Chess Trainer could not start",
    error.message || "An unexpected startup error occurred.",
  );
  app.quit();
});

app.on("before-quit", (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  void engine?.shutdown().finally(() => app.quit());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
