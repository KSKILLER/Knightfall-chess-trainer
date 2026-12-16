# Offline puzzle dataset

`puzzles.json` is a locally bundled, verified selection from the Lichess rated puzzle database. The source database is published under CC0 and its documented move sequence starts with the opponent's blunder; the following move is the solver's first move.

Source and license: https://database.lichess.org/

Regenerate the bundled sample (Node.js 22.15+ supplies the built-in Zstandard decompressor):

```powershell
npm run build:puzzles
```

By default this selects 2,000 verified puzzles with ratings from 800 to 2,600. To select a different size or use an already-downloaded CSV:

```powershell
node scripts/build-puzzles.mjs --count=2500
node scripts/build-puzzles.mjs --source=.\data\lichess-puzzles.csv --count=2000
```

The generator checks every UCI move against `chess.js` before writing the JSON. The app applies `moves[0]` automatically when a puzzle loads; the player then solves `moves[1]`, with opponent replies at `moves[2]`, `moves[4]`, and so on.
