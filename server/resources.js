import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export const STOCKFISH_FILENAME = "stockfish-windows-x86-64-universal.exe";

export function resolveEnginePath({
  isPackaged = false,
  resourcesPath,
  projectRoot = PROJECT_ROOT,
} = {}) {
  const engineDirectory = isPackaged
    ? path.join(resourcesPath, "stockfish")
    : path.join(projectRoot, "build", "stockfish");
  const candidates = [
    path.join(engineDirectory, STOCKFISH_FILENAME),
    path.join(engineDirectory, "stockfish.exe"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

export function resolvePuzzleDatasetPath({
  isPackaged = false,
  resourcesPath,
  projectRoot = PROJECT_ROOT,
} = {}) {
  return isPackaged
    ? path.join(resourcesPath, "puzzles", "puzzles.json")
    : path.join(projectRoot, "src", "data", "puzzles.json");
}

export function resolveEngineOverride(enginePath, projectRoot = PROJECT_ROOT) {
  if (typeof enginePath !== "string" || !enginePath.trim()) return null;
  const normalizedPath = enginePath.trim();
  return path.isAbsolute(normalizedPath)
    ? normalizedPath
    : path.resolve(projectRoot, normalizedPath);
}
