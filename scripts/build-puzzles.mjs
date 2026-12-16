import { createWriteStream, createReadStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createZstdDecompress } from "node:zlib";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = path.join(root, "src", "data", "puzzles.json");
const sourceUrl = "https://database.lichess.org/lichess_db_puzzle.csv.zst";
const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, ...value] = arg.replace(/^--/, "").split("=");
    return [key, value.join("=")];
  }),
);
const targetCount = Number(args.get("count") || 2000);
const maxScan = Number(args.get("max-scan") || 1_000_000);
const localSource = args.get("source");

if (!Number.isInteger(targetCount) || targetCount < 1000 || targetCount > 3000) {
  throw new Error("--count must be an integer from 1000 to 3000.");
}
if (!Number.isInteger(maxScan) || maxScan < 1000) {
  throw new Error("--max-scan must be an integer of at least 1000.");
}
if (!localSource && typeof createZstdDecompress !== "function") {
  throw new Error("Building from the online dataset requires Node.js 22.15 or later for Zstandard support.");
}

const themeBuckets = [
  "fork",
  "pin",
  "skewer",
  "discoveredAttack",
  "backRankMate",
  "mateIn1",
  "mateIn2",
  "mateIn3",
  "deflection",
  "underPromotion",
  "endgame",
];
const ratingBuckets = [
  { name: "800-1199", min: 800, max: 1199, share: 0.18 },
  { name: "1200-1599", min: 1200, max: 1599, share: 0.25 },
  { name: "1600-1999", min: 1600, max: 1999, share: 0.29 },
  { name: "2000-2600", min: 2000, max: 2600, share: 0.28 },
];

let randomState = 0x5eed1234;
function randomInt(max) {
  randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
  return randomState % max;
}

function reservoirAdd(bucket, record, capacity) {
  bucket.seen += 1;
  if (bucket.items.length < capacity) {
    bucket.items.push(record);
    return;
  }
  const index = randomInt(bucket.seen);
  if (index < capacity) bucket.items[index] = record;
}

function parseCsvLine(line) {
  const fields = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      fields.push(value);
      value = "";
    } else {
      value += character;
    }
  }
  fields.push(value);
  return fields;
}

function parseRecord(line) {
  const fields = parseCsvLine(line);
  if (fields.length < 8) return null;
  const [id, fen, moves, rating, , popularity, plays, themes] = fields;
  const parsedRating = Number(rating);
  const parsedPopularity = Number(popularity);
  if (
    !id ||
    !fen ||
    !moves ||
    !Number.isInteger(parsedRating) ||
    parsedRating < 800 ||
    parsedRating > 2600 ||
    parsedPopularity < 50 ||
    Number(plays) < 20
  ) {
    return null;
  }

  const themeList = themes.split(/\s+/).filter(Boolean);
  if (!themeList.length) return null;
  const moveList = moves.trim().split(/\s+/);
  if (moveList.length < 2) return null;
  return { id, fen, moves: moveList, rating: parsedRating, themes: themeList };
}

function applyUci(game, uci) {
  const match = uci.match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/);
  if (!match) throw new Error(`Invalid UCI move ${uci}.`);
  const move = game.move({
    from: match[1],
    to: match[2],
    ...(match[3] ? { promotion: match[3] } : {}),
  });
  if (!move) throw new Error(`Illegal UCI move ${uci}.`);
  return move;
}

function getObjective(themes, finalGame) {
  if (
    finalGame.isCheckmate() ||
    themes.some((theme) => /^mateIn[123]$/.test(theme) || theme === "mate")
  ) {
    return "Calculate accurately to deliver checkmate";
  }
  if (
    themes.some((theme) => ["promotion", "underPromotion"].includes(theme))
  ) {
    return "Calculate accurately to promote a pawn";
  }
  if (
    finalGame.isDraw() ||
    themes.some((theme) => ["equality", "drawish", "perpetualCheck"].includes(theme))
  ) {
    return "Calculate accurately to equalize / force a draw";
  }
  if (
    themes.some((theme) => ["defensiveMove", "defensive", "resource"].includes(theme))
  ) {
    return "Calculate accurately to defend and hold the position";
  }
  return "Calculate accurately to win decisive material";
}

function verifyRecord(record) {
  try {
    const finalGame = new Chess(record.fen);
    for (const move of record.moves) applyUci(finalGame, move);
    return {
      ...record,
      objective: getObjective(record.themes, finalGame),
    };
  } catch {
    return null;
  }
}

function ratingBucketFor(rating) {
  return ratingBuckets.find((bucket) => rating >= bucket.min && rating <= bucket.max)?.name;
}

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swap = randomInt(index + 1);
    [items[index], items[swap]] = [items[swap], items[index]];
  }
  return items;
}

async function getInput() {
  if (localSource) {
    const compressed = localSource.toLowerCase().endsWith(".zst");
    const file = createReadStream(path.resolve(localSource));
    const stream = compressed ? file.pipe(createZstdDecompress()) : file;
    return { stream, stop: () => file.destroy() };
  }

  console.log("Downloading the Lichess CC0 puzzle stream…");
  const response = await fetch(sourceUrl);
  if (!response.ok || !response.body) {
    throw new Error(`Puzzle dataset download failed with HTTP ${response.status}.`);
  }
  const source = Readable.fromWeb(response.body);
  const decompressor = createZstdDecompress();
  source.pipe(decompressor);
  return {
    stream: decompressor,
    stop: () => {
      source.destroy();
      decompressor.destroy();
    },
  };
}

const themeReservoirs = new Map(themeBuckets.map((theme) => [theme, { items: [], seen: 0 }]));
const ratingReservoirs = new Map(ratingBuckets.map((bucket) => [bucket.name, { items: [], seen: 0 }]));
const globalReservoir = { items: [], seen: 0 };
const themeCapacity = Math.max(200, Math.ceil(targetCount * 0.15));
const ratingCapacity = Math.max(500, Math.ceil(targetCount * 0.7));
const globalCapacity = targetCount * 2;
const input = await getInput();
const lines = createInterface({ input: input.stream, crlfDelay: Infinity });
let headerRead = false;
let scanned = 0;

for await (const line of lines) {
  if (!headerRead) {
    headerRead = true;
    continue;
  }
  scanned += 1;
  if (line) {
    const record = parseRecord(line);
    if (record) {
      const ratingBucket = ratingBucketFor(record.rating);
      if (ratingBucket) {
        reservoirAdd(ratingReservoirs.get(ratingBucket), record, ratingCapacity);
        reservoirAdd(globalReservoir, record, globalCapacity);
        for (const theme of record.themes) {
          const bucket = themeReservoirs.get(theme);
          if (bucket) reservoirAdd(bucket, record, themeCapacity);
        }
      }
    }
  }
  if (scanned >= maxScan) {
    lines.close();
    input.stop();
    break;
  }
}

const verified = new Map();
function getVerified(record) {
  if (!verified.has(record.id)) verified.set(record.id, verifyRecord(record));
  return verified.get(record.id);
}

const selected = new Map();
const themeQuota = Math.max(20, Math.floor(targetCount / themeBuckets.length / 4));
for (const theme of themeBuckets) {
  let added = 0;
  for (const record of shuffle([...themeReservoirs.get(theme).items])) {
    if (added >= themeQuota || selected.has(record.id)) continue;
    const valid = getVerified(record);
    if (valid) {
      selected.set(record.id, valid);
      added += 1;
    }
  }
}

const ratingTargets = new Map(
  ratingBuckets.map((bucket) => [bucket.name, Math.floor(targetCount * bucket.share)]),
);
let targetRemainder =
  targetCount - [...ratingTargets.values()].reduce((total, count) => total + count, 0);
for (const bucket of ratingBuckets) {
  if (targetRemainder <= 0) break;
  ratingTargets.set(bucket.name, ratingTargets.get(bucket.name) + 1);
  targetRemainder -= 1;
}

for (const bucket of ratingBuckets) {
  let selectedInBucket = [...selected.values()].filter(
    (record) => ratingBucketFor(record.rating) === bucket.name,
  ).length;
  for (const record of shuffle([...ratingReservoirs.get(bucket.name).items])) {
    if (selectedInBucket >= ratingTargets.get(bucket.name) || selected.has(record.id)) continue;
    const valid = getVerified(record);
    if (valid) {
      selected.set(record.id, valid);
      selectedInBucket += 1;
    }
  }
}

for (const record of shuffle([...globalReservoir.items])) {
  if (selected.size >= targetCount) break;
  if (selected.has(record.id)) continue;
  const valid = getVerified(record);
  if (valid) selected.set(record.id, valid);
}

const puzzles = shuffle([...selected.values()]).slice(0, targetCount);
if (puzzles.length < 1000) {
  throw new Error(
    `Only ${puzzles.length} verified puzzles were selected from ${scanned} records. Increase --max-scan and try again.`,
  );
}

await mkdir(path.dirname(outputPath), { recursive: true });
await new Promise((resolve, reject) => {
  const output = createWriteStream(outputPath, { encoding: "utf8" });
  output.on("error", reject);
  output.end(`${JSON.stringify(puzzles)}\n`, resolve);
});

const counts = Object.fromEntries(
  ratingBuckets.map((bucket) => [
    bucket.name,
    puzzles.filter((puzzle) => ratingBucketFor(puzzle.rating) === bucket.name).length,
  ]),
);
console.log(`Verified ${puzzles.length} puzzles from ${scanned} source rows.`);
console.log(`Rating distribution: ${JSON.stringify(counts)}`);
console.log(`Wrote ${path.relative(root, outputPath)}.`);
