# Knightfall Chess Trainer

**A focused, offline chess trainer for serious over-the-board calculation.** Play against Stockfish 19, work through a locally bundled set of rated tactics, and track your progress without an account or a network connection.

## Features

- **Offline tactical training:** 2,000+ verified Lichess puzzles, rating filters, tactical themes, calculation hints, optional three- or five-minute clocks, and an Elo-style rating with streak and attempt history.
- **Stockfish 19 engine play:** Adjustable difficulty from 1–20, with the engine running locally on your PC.
- **Classical training controls:** Optional move confirmation, legal promotion choices including underpromotions, takeback, and move history.
- **Chess.com-style board tools:** Click or drag to move, draw annotations by right-clicking and dragging, flip the board, and review captured pieces.
- **PGN export and analysis:** Copy your game as PGN or send a puzzle position to the Stockfish analysis board.
- **Private by design:** Games, puzzles, and progress stay on your device.

## Download and install (Windows)

Open the **Releases** section of this GitHub repository or the Knightfall Chess Trainer project page on itch.io.

Choose either distribution:

1. **Installer:** Download `Knightfall-Chess-Trainer-Setup-<version>.exe`, run it, and follow the setup wizard. A desktop shortcut is created by default.
2. **Portable:** Download `Knightfall-Chess-Trainer-<version>-win-x64.zip`, extract the folder, and run `Knightfall Chess Trainer.exe`. Keep the extracted folder together; it contains the engine and offline puzzle data.

Windows SmartScreen may warn that an independent release is unsigned. Only continue if you downloaded the installer from the official project release page and trust its source; Windows may offer **More info → Run anyway**.

No separate Stockfish download, Node.js installation, `.env` file, account, or internet connection is required to play a packaged release.

## Developer setup

Requirements: Windows 10/11 x64 and Node.js 22.15 or later.

```powershell
npm install
npm run dev
```

The development command obtains the official Stockfish 19 Windows x64 universal binary if it is not already present, starts the local UCI bridge and Vite, and prints the browser URL. No `.env` setup is required. To use a different local engine, set `STOCKFISH_PATH` in the environment or use **Choose…** in Game Settings in the desktop app.

Build both release distributions:

```powershell
npm test
npm run build:exe
```

The build automatically downloads Stockfish 19 from its official release when the local binary is absent, verifies the archive checksum, and packages it together with the offline puzzle dataset. Artifacts are written to `release/`:

- `Knightfall-Chess-Trainer-Setup-<version>.exe` — NSIS installer.
- `Knightfall-Chess-Trainer-<version>-win-x64.zip` — zipped portable application.

The binary and generated packages are excluded from Git; `npm run dev` and `npm run build:exe` fetch the engine as needed. Puzzle data is loaded only when entering Puzzles mode. To regenerate the included 1,000–3,000 puzzle sample from the Lichess CC0 database, use Node.js 22.15+:

```powershell
npm run build:puzzles
npm run build:puzzles -- --count=2500
```

## Open-source licenses

Knightfall Chess Trainer is distributed under the **GNU General Public License v3.0**; see [LICENSE](./LICENSE). The release also includes Stockfish 19, which is GPLv3-licensed. Its corresponding source is available from the [official Stockfish 19 source release](https://github.com/official-stockfish/Stockfish/tree/sf_19).

The offline puzzle dataset is from the [Lichess rated puzzle database](https://database.lichess.org/) and is dedicated to the public domain under CC0. Additional attributions and links are in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
