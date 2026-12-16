import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { Chess } from "chess.js";
import packageJson from "../package.json" with { type: "json" };
import {
  PROJECT_ROOT,
  STOCKFISH_FILENAME,
  resolveEngineOverride,
  resolveEnginePath,
  resolvePuzzleDatasetPath,
} from "../server/resources.js";

test("engine and puzzle resources resolve from the project or packaged resources root", () => {
  const resourcesPath = path.join("release-root", "resources");
  const projectRoot = path.join("checkout", "knightfall-chess-trainer");

  assert.equal(
    resolveEnginePath({ isPackaged: true, resourcesPath }),
    path.join(resourcesPath, "stockfish", STOCKFISH_FILENAME),
  );
  assert.equal(
    resolvePuzzleDatasetPath({ isPackaged: true, resourcesPath }),
    path.join(resourcesPath, "puzzles", "puzzles.json"),
  );
  assert.equal(
    resolveEnginePath({ projectRoot }),
    path.join(projectRoot, "build", "stockfish", STOCKFISH_FILENAME),
  );
  assert.equal(
    resolvePuzzleDatasetPath({ projectRoot }),
    path.join(projectRoot, "src", "data", "puzzles.json"),
  );
  assert.equal(
    resolveEngineOverride("build/stockfish/custom.exe", projectRoot),
    path.resolve(projectRoot, "build/stockfish/custom.exe"),
  );
  assert.equal(resolveEngineOverride(null, projectRoot), null);
});

test("release configuration includes the Stockfish engine and offline puzzle dataset", () => {
  assert.equal(packageJson.name, "knightfall-chess-trainer");
  assert.equal(packageJson.build.productName, "Knightfall Chess Trainer");
  assert.equal(packageJson.build.appId, "com.hatab.knightfall-chess-trainer");
  assert.deepEqual(
    packageJson.build.win.target.map((target) => target.target),
    ["nsis", "zip"],
  );
  assert.ok(
    packageJson.build.extraResources.some(
      (resource) => resource.from === "src/data/puzzles.json" && resource.to === "puzzles/puzzles.json",
    ),
  );
  assert.ok(
    packageJson.build.extraResources.some(
      (resource) =>
        resource.from === "build/stockfish/stockfish-windows-x86-64-universal.exe" &&
        resource.to === "stockfish/stockfish-windows-x86-64-universal.exe",
    ),
  );
});

test("the bundled offline puzzle dataset has legal, complete move sequences", async () => {
  const puzzlePath = path.join(PROJECT_ROOT, "src", "data", "puzzles.json");
  const puzzles = JSON.parse(await readFile(puzzlePath, "utf8"));
  assert.ok(puzzles.length >= 1000 && puzzles.length <= 3000);

  for (const puzzle of puzzles) {
    assert.equal(typeof puzzle.id, "string");
    assert.ok(puzzle.rating >= 800 && puzzle.rating <= 2600);
    assert.ok(Array.isArray(puzzle.themes) && puzzle.themes.length > 0);
    assert.equal(typeof puzzle.objective, "string");
    const game = new Chess(puzzle.fen);
    for (const uci of puzzle.moves) {
      const move = game.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {}),
      });
      assert.ok(move, `Puzzle ${puzzle.id} has illegal move ${uci}.`);
    }
  }
});
