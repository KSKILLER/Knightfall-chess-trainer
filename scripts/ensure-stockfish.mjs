import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const executableName = "stockfish-windows-x86-64-universal.exe";
const executablePath = path.join(root, "build", "stockfish", executableName);
const downloadUrl =
  "https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-windows-x86-64-universal.zip";
const expectedSha256 =
  "3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7";
const forceDownload = process.argv.includes("--force");
const execFileAsync = promisify(execFile);

try {
  const existing = await stat(executablePath);
  if (!forceDownload && existing.size > 50_000_000) {
    console.log(`Using bundled Stockfish 19 at ${path.relative(root, executablePath)}.`);
    process.exit(0);
  }
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

console.log("Downloading the official Stockfish 19 Windows x64 universal build…");
const response = await fetch(downloadUrl);
if (!response.ok || !response.body) {
  throw new Error(`Stockfish download failed with HTTP ${response.status}.`);
}

const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), `knightfall-stockfish-${randomUUID()}-`));
const archivePath = path.join(temporaryDirectory, "stockfish.zip");
const extractionPath = path.join(temporaryDirectory, "extracted");
const hash = createHash("sha256");
const hashStream = new Transform({
  transform(chunk, _encoding, callback) {
    hash.update(chunk);
    callback(null, chunk);
  },
});

async function findExecutable(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = await findExecutable(entryPath);
      if (nested) return nested;
    } else if (entry.name.toLowerCase() === executableName) {
      return entryPath;
    }
  }
  return null;
}

function quotePowerShell(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

try {
  await pipeline(
    Readable.fromWeb(response.body),
    hashStream,
    createWriteStream(archivePath),
  );
  const actualSha256 = hash.digest("hex");
  if (actualSha256 !== expectedSha256) {
    throw new Error(`Stockfish archive checksum mismatch: ${actualSha256}.`);
  }

  await mkdir(extractionPath, { recursive: true });
  const extractionCommand =
    `Expand-Archive -LiteralPath ${quotePowerShell(archivePath)} ` +
    `-DestinationPath ${quotePowerShell(extractionPath)} -Force`;
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", extractionCommand],
    { windowsHide: true, maxBuffer: 1024 * 1024 },
  );
  const extractedExecutable = await findExecutable(extractionPath);
  if (!extractedExecutable) {
    throw new Error(`The Stockfish archive did not contain ${executableName}.`);
  }

  await mkdir(path.dirname(executablePath), { recursive: true });
  await copyFile(extractedExecutable, executablePath);
  const downloadedExecutable = await stat(executablePath);
  if (downloadedExecutable.size < 50_000_000) {
    throw new Error("The downloaded Stockfish executable is unexpectedly small.");
  }
  console.log(`Installed Stockfish 19 at ${path.relative(root, executablePath)}.`);
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
