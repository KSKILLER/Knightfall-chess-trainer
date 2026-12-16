import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";

const PIECES = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};
const PROMOTIONS = ["q", "r", "b", "n"];
const PIECE_NAMES = { q: "Queen", r: "Rook", b: "Bishop", n: "Knight" };
const TRAINING_KEY = "nightfall.puzzle-training.v1";
const THEMES = [
  ["all", "All themes"],
  ["fork", "Fork"],
  ["pin", "Pin"],
  ["skewer", "Skewer"],
  ["discoveredAttack", "Discovered Attack"],
  ["backRankMate", "Back Rank Mate"],
  ["mateIn1", "Mate in 1"],
  ["mateIn2", "Mate in 2"],
  ["mateIn3", "Mate in 3"],
  ["deflection", "Deflection"],
  ["underPromotion", "Underpromotion"],
  ["endgame", "Endgame"],
];
const RATING_RANGES = [
  ["all", "All ratings"],
  ["under1200", "Under 1200"],
  ["1200-1600", "1200–1600"],
  ["1600-2000", "1600–2000"],
  ["2000plus", "2000+"],
];

function opposite(color) {
  return color === "w" ? "b" : "w";
}

function getPieceAt(game, square) {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  return game.board()[8 - rank][file];
}

function applyUci(game, uci) {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci[4];
  return game.move({ from, to, ...(promotion ? { promotion } : {}) });
}

function getTraining() {
  try {
    const saved = JSON.parse(localStorage.getItem(TRAINING_KEY) || "null");
    if (
      saved &&
      Number.isFinite(saved.rating) &&
      Number.isInteger(saved.currentStreak) &&
      Number.isInteger(saved.bestStreak) &&
      Array.isArray(saved.solvedHistory)
    ) {
      return saved;
    }
  } catch (error) {
    console.error("Could not read puzzle training history:", error);
  }
  return { rating: 1200, currentStreak: 0, bestStreak: 0, solvedHistory: [] };
}

function inRatingRange(rating, range) {
  if (range === "under1200") return rating < 1200;
  if (range === "1200-1600") return rating >= 1200 && rating < 1600;
  if (range === "1600-2000") return rating >= 1600 && rating < 2000;
  if (range === "2000plus") return rating >= 2000;
  return true;
}

function formatClock(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function getSquareAtPoint(x, y) {
  return document.elementFromPoint(x, y)?.closest("[data-square]")?.dataset.square ?? null;
}

function readMoveText(game) {
  return game.history({ verbose: true }).map((move) => `${move.color === "w" ? "White" : "Black"} ${move.san}`);
}

function PuzzleBoard({
  game,
  fen,
  orientation,
  selectedSquare,
  legalTargets,
  onSquareClick,
  onMoveDrop,
  disabled,
  lastMove,
  hintFrom,
  hintArrow,
}) {
  const arrowDrawing = useRef(null);
  const [arrows, setArrows] = useState([]);
  const [previewArrow, setPreviewArrow] = useState(null);
  const files = orientation === "w" ? "abcdefgh".split("") : "hgfedcba".split("");
  const ranks = orientation === "w" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const visibleArrows =
    previewArrow && previewArrow.from !== previewArrow.to
      ? [...arrows, previewArrow]
      : arrows;

  useEffect(() => {
    setArrows([]);
    arrowDrawing.current = null;
    setPreviewArrow(null);
  }, [fen]);

  const onPointerDown = (event) => {
    if (event.button !== 2) return;
    const square = event.target.closest("[data-square]")?.dataset.square;
    if (!square) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const arrow = { pointerId: event.pointerId, from: square, to: square };
    arrowDrawing.current = arrow;
    setPreviewArrow(arrow);
  };

  const onPointerMove = (event) => {
    const current = arrowDrawing.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const square = getSquareAtPoint(event.clientX, event.clientY);
    if (!square || square === current.to) return;
    const next = { ...current, to: square };
    arrowDrawing.current = next;
    setPreviewArrow(next);
  };

  const finishArrow = (event, commit) => {
    const current = arrowDrawing.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const target = getSquareAtPoint(event.clientX, event.clientY);
    arrowDrawing.current = null;
    setPreviewArrow(null);
    if (!commit || !target || target === current.from) return;
    setArrows((currentArrows) => {
      const index = currentArrows.findIndex(
        (arrow) => arrow.from === current.from && arrow.to === target,
      );
      if (index >= 0) return currentArrows.filter((_, arrowIndex) => arrowIndex !== index);
      return [...currentArrows, { from: current.from, to: target }];
    });
  };

  const renderArrow = (arrow, index, className = "move-arrows") => {
    const x1 = (files.indexOf(arrow.from[0]) + 0.5) * 100;
    const y1 = (ranks.indexOf(Number(arrow.from[1])) + 0.5) * 100;
    const x2 = (files.indexOf(arrow.to[0]) + 0.5) * 100;
    const y2 = (ranks.indexOf(Number(arrow.to[1])) + 0.5) * 100;
    return (
      <line
        className={className}
        key={`${arrow.from}-${arrow.to}-${index}`}
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        markerEnd="url(#puzzle-arrowhead)"
      />
    );
  };

  return (
    <div
      className="chessboard puzzle-board"
      role="grid"
      aria-label="Puzzle chess board"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finishArrow(event, true)}
      onPointerCancel={(event) => finishArrow(event, false)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {ranks.map((rank) =>
        files.map((file) => {
          const square = `${file}${rank}`;
          const piece = getPieceAt(game, square);
          const light = (file.charCodeAt(0) - 97 + rank) % 2 === 0;
          const isLast = lastMove?.from === square || lastMove?.to === square;
          const classes = [
            "square",
            light ? "light-square" : "dark-square",
            selectedSquare === square ? "selected-square" : "",
            legalTargets.has(square) ? "legal-target" : "",
            hintFrom === square ? "hint-from-square" : "",
            isLast ? "last-move-square" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              type="button"
              role="gridcell"
              key={square}
              data-square={square}
              className={classes}
              aria-label={`${piece ? `${piece.color === "w" ? "White" : "Black"} ${piece.type}` : "Empty"} ${square}`}
              disabled={disabled}
              onClick={() => onSquareClick(square)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                onMoveDrop(event.dataTransfer.getData("text/plain"), square);
              }}
              onDragStart={(event) => {
                if (!piece || piece.color !== game.turn() || disabled) {
                  event.preventDefault();
                  return;
                }
                event.dataTransfer.setData("text/plain", square);
                event.dataTransfer.effectAllowed = "move";
              }}
              draggable={Boolean(piece && piece.color === game.turn() && !disabled)}
            >
              {file === files[0] && <span className="coordinate rank-coordinate">{rank}</span>}
              {rank === ranks[ranks.length - 1] && <span className="coordinate file-coordinate">{file}</span>}
              {piece && (
                <span className={`chess-piece ${piece.color === "w" ? "white-piece" : "black-piece"}`}>
                  {PIECES[piece.color][piece.type]}
                </span>
              )}
            </button>
          );
        }),
      )}
      {visibleArrows.length > 0 || hintArrow ? (
        <svg className="move-arrows puzzle-arrows" viewBox="0 0 800 800" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <marker id="puzzle-arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="36" markerHeight="36" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#f2a521" />
            </marker>
          </defs>
          {visibleArrows.map((arrow, index) => renderArrow(arrow, index))}
          {hintArrow && renderArrow(hintArrow, "hint", "hint-arrow")}
        </svg>
      ) : null}
    </div>
  );
}

function Puzzles({ onBack, onAnalyze }) {
  const gameRef = useRef(new Chess());
  const currentPuzzleRef = useRef(null);
  const timeoutRef = useRef(null);
  const failedMovesRef = useRef(new Set());
  const finishedRef = useRef(false);
  const [currentPuzzle, setCurrentPuzzle] = useState(null);
  const [fen, setFen] = useState("");
  const [orientation, setOrientation] = useState("w");
  const [lineIndex, setLineIndex] = useState(1);
  const [selectedSquare, setSelectedSquare] = useState(null);
  const [promotionMove, setPromotionMove] = useState(null);
  const [lastMove, setLastMove] = useState(null);
  const [hintLevel, setHintLevel] = useState(0);
  const [hintArrow, setHintArrow] = useState(null);
  const [hintFrom, setHintFrom] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [waitingReply, setWaitingReply] = useState(false);
  const [solved, setSolved] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [solutionMode, setSolutionMode] = useState(false);
  const [solutionComplete, setSolutionComplete] = useState(false);
  const [sessionId, setSessionId] = useState(0);
  const [puzzles, setPuzzles] = useState([]);
  const [puzzlesLoading, setPuzzlesLoading] = useState(true);
  const [puzzlesError, setPuzzlesError] = useState("");
  const [puzzleLoadAttempt, setPuzzleLoadAttempt] = useState(0);
  const [ratingRange, setRatingRange] = useState("all");
  const [themeFilter, setThemeFilter] = useState("all");
  const [timerMode, setTimerMode] = useState("off");
  const [timeRemaining, setTimeRemaining] = useState(0);
  const [training, setTraining] = useState(getTraining);

  useEffect(() => {
    let active = true;
    setPuzzlesLoading(true);
    setPuzzlesError("");

    const loadDataset = window.stockfish?.loadPuzzles
      ? window.stockfish.loadPuzzles()
      : import.meta.env.DEV
        ? import("./data/puzzles.json").then((module) => module.default)
        : Promise.reject(new Error("The desktop puzzle data bridge is unavailable."));

    Promise.resolve(loadDataset)
      .then((dataset) => {
        if (!Array.isArray(dataset)) {
          throw new Error("The offline puzzle dataset is not a JSON array.");
        }
        if (active) setPuzzles(dataset);
      })
      .catch((error) => {
        if (active) setPuzzlesError(error.message || "Could not load offline puzzles.");
      })
      .finally(() => {
        if (active) setPuzzlesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [puzzleLoadAttempt]);

  const filteredPuzzles = useMemo(
    () =>
      puzzles.filter(
        (puzzle) =>
          inRatingRange(puzzle.rating, ratingRange) &&
          (themeFilter === "all" || puzzle.themes.includes(themeFilter)),
      ),
    [ratingRange, themeFilter],
  );
  const game = gameRef.current;
  const legalTargets = useMemo(() => {
    if (!selectedSquare) return new Set();
    return new Set(game.moves({ square: selectedSquare, verbose: true }).map((move) => move.to));
  }, [fen, game, selectedSquare]);
  const currentTurn = game.turn();

  const updateTraining = useCallback((updater) => {
    setTraining((previous) => {
      const next = updater(previous);
      try {
        localStorage.setItem(TRAINING_KEY, JSON.stringify(next));
      } catch (error) {
        console.error("Could not save puzzle training history:", error);
      }
      return next;
    });
  }, []);

  const loadPuzzle = useCallback((puzzle) => {
    window.clearTimeout(timeoutRef.current);
    currentPuzzleRef.current = puzzle;
    failedMovesRef.current = new Set();
    finishedRef.current = false;
    const nextGame = new Chess(puzzle.fen);
    const blunder = applyUci(nextGame, puzzle.moves[0]);
    gameRef.current = nextGame;
    setCurrentPuzzle(puzzle);
    setFen(nextGame.fen());
    setOrientation(nextGame.turn());
    setLineIndex(1);
    setSelectedSquare(null);
    setPromotionMove(null);
    setLastMove(blunder);
    setHintLevel(0);
    setHintFrom(null);
    setHintArrow(null);
    setFeedback(null);
    setWaitingReply(false);
    setSolved(false);
    setTimedOut(false);
    setSolutionMode(false);
    setSolutionComplete(false);
    setSessionId((id) => id + 1);
  }, []);

  const loadNextPuzzle = useCallback(() => {
    if (!filteredPuzzles.length) {
      setCurrentPuzzle(null);
      currentPuzzleRef.current = null;
      return;
    }
    let candidates = filteredPuzzles;
    if (candidates.length > 1 && currentPuzzleRef.current) {
      candidates = candidates.filter((puzzle) => puzzle.id !== currentPuzzleRef.current.id);
    }
    loadPuzzle(candidates[Math.floor(Math.random() * candidates.length)]);
  }, [filteredPuzzles, loadPuzzle]);

  useEffect(() => {
    loadNextPuzzle();
  }, [loadNextPuzzle]);

  const recordFailure = useCallback(
    (attempt) => {
      if (!currentPuzzleRef.current) return;
      updateTraining((previous) => {
        const next = {
          ...previous,
          rating: Math.max(100, previous.rating - 8),
          currentStreak: 0,
          solvedHistory: [
            {
              id: currentPuzzleRef.current.id,
              rating: currentPuzzleRef.current.rating,
              result: "miss",
              attempt,
              at: Date.now(),
            },
            ...previous.solvedHistory,
          ].slice(0, 100),
        };
        return next;
      });
    },
    [updateTraining],
  );

  const finishPuzzle = useCallback(() => {
    if (finishedRef.current || !currentPuzzle) return;
    finishedRef.current = true;
    setSolved(true);
    setWaitingReply(false);
    setSolutionMode(false);
    setFeedback({ type: "success", text: "Correct! Puzzle solved." });
    updateTraining((previous) => {
      const clean = hintLevel === 0 && failedMovesRef.current.size === 0;
      const nextStreak = previous.currentStreak + 1;
      return {
        rating: previous.rating + (clean ? 12 : 0),
        currentStreak: nextStreak,
        bestStreak: Math.max(previous.bestStreak, nextStreak),
        solvedHistory: [
          {
            id: currentPuzzle.id,
            rating: currentPuzzle.rating,
            result: "solved",
            clean,
            at: Date.now(),
          },
          ...previous.solvedHistory,
        ].slice(0, 100),
      };
    });
  }, [currentPuzzle, hintLevel, updateTraining]);

  useEffect(() => {
    setTimeRemaining(timerMode === "off" ? 0 : Number(timerMode) * 60);
  }, [sessionId, timerMode]);

  useEffect(() => {
    if (timerMode === "off" || !currentPuzzle || solved || timedOut || solutionMode || solutionComplete) return undefined;
    const interval = window.setInterval(() => {
      setTimeRemaining((remaining) => {
        if (remaining <= 1) {
          window.clearInterval(interval);
          window.setTimeout(() => {
            if (finishedRef.current) return;
            finishedRef.current = true;
            recordFailure("time");
            setTimedOut(true);
            setWaitingReply(false);
            setFeedback({ type: "error", text: "Calculation time expired. Retry or reveal the solution." });
          }, 0);
          return 0;
        }
        return remaining - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [currentPuzzle, recordFailure, sessionId, solved, solutionComplete, solutionMode, timedOut, timerMode]);

  useEffect(
    () => () => {
      window.clearTimeout(timeoutRef.current);
    },
    [],
  );

  const handleHint = useCallback(() => {
    if (!currentPuzzle || solved || timedOut || solutionComplete || solutionMode) return;
    const answer = currentPuzzle.moves[lineIndex];
    if (!answer) return;
    setHintLevel((level) => {
      const next = Math.min(2, level + 1);
      setHintFrom(answer.slice(0, 2));
      if (next >= 2) setHintArrow({ from: answer.slice(0, 2), to: answer.slice(2, 4) });
      setFeedback({
        type: "hint",
        text: next === 1 ? "Look at the highlighted piece." : "Follow the arrow to the target square.",
      });
      return next;
    });
  }, [currentPuzzle, lineIndex, solutionComplete, solutionMode, solved, timedOut]);

  const playPlayerMove = useCallback(
    (moveSpec) => {
      if (!currentPuzzle || solved || timedOut || solutionComplete || waitingReply || solutionMode) return;
      const attempted = `${moveSpec.from}${moveSpec.to}${moveSpec.promotion ?? ""}`;
      const expected = currentPuzzle.moves[lineIndex];
      if (attempted !== expected) {
        if (!failedMovesRef.current.has(attempted)) {
          failedMovesRef.current.add(attempted);
          recordFailure(attempted);
        }
        setFeedback({ type: "error", text: "Not the solution. Recalculate and try again." });
        setSelectedSquare(null);
        setPromotionMove(null);
        return;
      }

      const move = gameRef.current.move(moveSpec);
      if (!move) return;
      setFen(gameRef.current.fen());
      setLastMove(move);
      setLineIndex((index) => index + 1);
      setSelectedSquare(null);
      setPromotionMove(null);
      setHintFrom(null);
      setHintArrow(null);
      setFeedback({ type: "success", text: "That's it. Now find the continuation." });

      if (lineIndex + 1 >= currentPuzzle.moves.length) {
        finishPuzzle();
        return;
      }

      setWaitingReply(true);
      timeoutRef.current = window.setTimeout(() => {
        const reply = applyUci(gameRef.current, currentPuzzle.moves[lineIndex + 1]);
        if (!reply) {
          setFeedback({ type: "error", text: "The puzzle reply could not be played." });
          setWaitingReply(false);
          return;
        }
        setFen(gameRef.current.fen());
        setLastMove(reply);
        setLineIndex((index) => index + 1);
        setWaitingReply(false);
        if (lineIndex + 2 >= currentPuzzle.moves.length) finishPuzzle();
      }, 500);
    },
    [currentPuzzle, finishPuzzle, lineIndex, recordFailure, solutionComplete, solutionMode, solved, timedOut, waitingReply],
  );

  const handleSquareClick = useCallback(
    (square) => {
      if (!currentPuzzle || solved || timedOut || solutionComplete || waitingReply || solutionMode) return;
      if (!selectedSquare) {
        const piece = getPieceAt(gameRef.current, square);
        if (piece?.color === gameRef.current.turn()) setSelectedSquare(square);
        return;
      }

      const options = gameRef.current.moves({ square: selectedSquare, verbose: true });
      const matching = options.filter((move) => move.to === square);
      if (matching.some((move) => move.promotion)) {
        setPromotionMove({ from: selectedSquare, to: square });
        setSelectedSquare(null);
        return;
      }
      if (matching.length) {
        playPlayerMove({ from: selectedSquare, to: square });
        return;
      }

      const piece = getPieceAt(gameRef.current, square);
      setSelectedSquare(piece?.color === gameRef.current.turn() ? square : null);
    },
    [currentPuzzle, playPlayerMove, selectedSquare, solutionComplete, solutionMode, solved, timedOut, waitingReply],
  );

  const handleMoveDrop = useCallback(
    (from, to) => {
      if (!from || !currentPuzzle || solved || timedOut || solutionComplete || waitingReply || solutionMode) return;
      const options = gameRef.current.moves({ square: from, verbose: true }).filter((move) => move.to === to);
      if (!options.length) return;
      if (options.some((move) => move.promotion)) {
        setPromotionMove({ from, to });
        setSelectedSquare(null);
        return;
      }
      playPlayerMove({ from, to });
    },
    [currentPuzzle, playPlayerMove, solutionComplete, solutionMode, solved, timedOut, waitingReply],
  );

  const retryPuzzle = useCallback(() => {
    if (currentPuzzle) loadPuzzle(currentPuzzle);
  }, [currentPuzzle, loadPuzzle]);

  const showSolution = useCallback(() => {
    if (!currentPuzzle || solved || solutionComplete || solutionMode) return;
    setSolutionMode(true);
    setFeedback({ type: "hint", text: "Solution line:" });
    setHintFrom(null);
    setHintArrow(null);
  }, [currentPuzzle, solutionMode, solved]);

  useEffect(() => {
    if (!solutionMode || !currentPuzzle) return undefined;
    if (lineIndex >= currentPuzzle.moves.length) {
      setSolutionMode(false);
      setSolutionComplete(true);
      setFeedback({ type: "hint", text: "Solution complete. Retry or load another puzzle." });
      return undefined;
    }

    timeoutRef.current = window.setTimeout(() => {
      const move = applyUci(gameRef.current, currentPuzzle.moves[lineIndex]);
      if (!move) {
        setSolutionMode(false);
        setFeedback({ type: "error", text: "The saved solution contains an illegal move." });
        return;
      }
      setFen(gameRef.current.fen());
      setLastMove(move);
      setLineIndex((index) => index + 1);
    }, 850);
    return () => window.clearTimeout(timeoutRef.current);
  }, [currentPuzzle, lineIndex, solutionMode]);

  const analyzePuzzle = useCallback(() => {
    if (!currentPuzzle) return;
    onAnalyze({
      fen: currentPuzzle.fen,
      moves: [currentPuzzle.moves[0]],
      puzzleId: currentPuzzle.id,
      title: currentPuzzle.objective,
    });
  }, [currentPuzzle, onAnalyze]);

  const currentHistory = useMemo(() => readMoveText(game), [fen, game]);
  const failedCurrentPuzzle = failedMovesRef.current.size > 0;
  const boardLocked = solved || timedOut || solutionComplete || waitingReply || solutionMode || !currentPuzzle;
  const history = training.solvedHistory.slice(0, 8);

  return (
    <main className="app-shell puzzle-app">
      <header className="topbar">
        <a className="brand" href="/" onClick={(event) => { event.preventDefault(); onBack(); }} aria-label="Back to Knightfall Chess Trainer">
          <span className="brand-mark">♞</span>
          <span>Knightfall <span className="brand-light">Chess Trainer</span></span>
        </a>
        <nav className="mode-tabs" aria-label="Game mode">
          <button type="button" className="mode-tab" onClick={onBack}>Play</button>
          <button type="button" className="mode-tab active">Puzzles</button>
        </nav>
        <div className="engine-pill"><span className="connection-dot online" /> Offline puzzle training</div>
      </header>

      <div className="puzzle-page-heading">
        <div>
          <p className="eyebrow">CLASSICAL CALCULATION TRAINING</p>
          <h1>Find the winning continuation.</h1>
          <p className="subheading">Real, rated positions. Take your time and calculate the whole line.</p>
        </div>
        <div className="puzzle-rating-card">
          <span>PUZZLE RATING</span>
          <strong>{training.rating}</strong>
          <small>±12 for a clean solve</small>
        </div>
      </div>

      <div className="training-stats">
        <div><span>CURRENT STREAK</span><strong>{training.currentStreak}</strong></div>
        <div><span>BEST STREAK</span><strong>{training.bestStreak}</strong></div>
        <div><span>PUZZLES AVAILABLE</span><strong>{filteredPuzzles.length.toLocaleString()}</strong></div>
      </div>

      <div className="puzzle-layout">
        <section className="puzzle-play-column">
          {puzzlesLoading ? (
            <div className="panel objective-panel"><h2>Loading offline puzzles…</h2></div>
          ) : puzzlesError ? (
            <div className="panel objective-panel puzzle-load-error" role="alert">
              <div>
                <h2>Offline puzzles could not be loaded.</h2>
                <p>{puzzlesError}</p>
              </div>
              <button
                type="button"
                className="button button-muted"
                onClick={() => setPuzzleLoadAttempt((attempt) => attempt + 1)}
              >
                Retry
              </button>
            </div>
          ) : currentPuzzle ? (
            <div className="panel objective-panel">
              <div className="objective-icon">◎</div>
              <div>
                <p className="eyebrow">OBJECTIVE · {currentPuzzle.rating} RATED</p>
                <h2>{currentPuzzle.objective}</h2>
                <div className="theme-chips">
                  {currentPuzzle.themes.slice(0, 4).map((theme) => <span key={theme}>{theme.replace(/[A-Z]/g, (letter) => ` ${letter}`).trim()}</span>)}
                </div>
              </div>
              <span className="puzzle-turn-badge">{currentTurn === "w" ? "White" : "Black"} to Move</span>
            </div>
          ) : (
            <div className="panel objective-panel"><h2>No puzzles match those filters.</h2></div>
          )}

          <div className="puzzle-board-layout">
            <div className="board-frame">
              {currentPuzzle && (
                <div className="opponent-bar player-bar">
                  <div className="avatar engine-avatar">{currentTurn === "w" ? "♟" : "♙"}</div>
                  <div className="player-name">
                    <strong>Find the best move</strong>
                    <span>Position after the opponent's blunder</span>
                  </div>
                  {timerMode !== "off" && (
                    <span className={`puzzle-clock ${timeRemaining < 30 ? "clock-low" : ""}`}>
                      {formatClock(timeRemaining)}
                    </span>
                  )}
                </div>
              )}
              {currentPuzzle && (
                <div className="board-wrap">
                  <PuzzleBoard
                    game={game}
                    fen={fen}
                    orientation={orientation}
                    selectedSquare={selectedSquare}
                    legalTargets={legalTargets}
                    onSquareClick={handleSquareClick}
                    onMoveDrop={handleMoveDrop}
                    disabled={boardLocked}
                    lastMove={lastMove}
                    hintFrom={hintFrom}
                    hintArrow={hintArrow}
                  />
                </div>
              )}
              {currentPuzzle && (
                <div className="opponent-bar player-bar bottom-player">
                  <div className="avatar human-avatar">{currentTurn === "w" ? "♙" : "♟"}</div>
                  <div className="player-name">
                    <strong>You</strong>
                    <span>Solving as {orientation === "w" ? "White" : "Black"}</span>
                  </div>
                  <span className={`turn-indicator ${!boardLocked ? "turn-active" : ""}`}>
                    {solved ? "SOLVED" : timedOut ? "TIME EXPIRED" : solutionComplete ? "SOLUTION COMPLETE" : waitingReply ? "OPPONENT REPLY" : solutionMode ? "SOLUTION" : `${currentTurn === "w" ? "WHITE" : "BLACK"} TO MOVE`}
                  </span>
                </div>
              )}
            </div>

            {currentPuzzle && (
              <section className="panel puzzle-history-panel">
                <div className="panel-heading compact-heading">
                  <h2>Calculation line</h2>
                  <span className="tiny-label">{currentHistory.length} PLIES</span>
                </div>
                <ol className="puzzle-move-list">
                  {currentHistory.map((move, index) => (
                    <li key={`${move}-${index}`} className={index === currentHistory.length - 1 ? "latest-move" : ""}>
                      <span>{Math.floor(index / 2) + 1}{index % 2 === 0 ? "." : "…"}</span>
                      <strong>{move.split(" ").slice(1).join(" ")}</strong>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>

          {feedback && (
            <div className={`puzzle-feedback feedback-${feedback.type}`} role="status" aria-live="polite">
              <span>{feedback.type === "success" ? "✓" : feedback.type === "error" ? "✕" : "i"}</span>
              {feedback.text}
            </div>
          )}
          {promotionMove && (
            <div className="decision-panel promotion-panel">
              <div><strong>Choose your promotion</strong><span>Select the exact piece, including underpromotions.</span></div>
              <div className="promotion-options">
                {PROMOTIONS.map((piece) => (
                  <button
                    type="button"
                    className="promotion-choice"
                    key={piece}
                    aria-label={`Promote to ${PIECE_NAMES[piece]}`}
                    onClick={() => playPlayerMove({ ...promotionMove, promotion: piece })}
                  >
                    <span>{PIECES[orientation][piece]}</span><small>{PIECE_NAMES[piece]}</small>
                  </button>
                ))}
                <button type="button" className="button button-muted" onClick={() => setPromotionMove(null)}>Cancel</button>
              </div>
            </div>
          )}

          <div className="puzzle-controls">
            <button type="button" className="button button-muted" onClick={handleHint} disabled={!currentPuzzle || solved || timedOut || solutionComplete || solutionMode || hintLevel >= 2}>
              {hintLevel === 0 ? "Hint" : hintLevel === 1 ? "Hint: reveal target" : "Hints used"}
            </button>
            <button type="button" className="button button-muted" onClick={retryPuzzle} disabled={!currentPuzzle}>Retry</button>
            <button type="button" className="button button-muted" onClick={showSolution} disabled={!currentPuzzle || solved || solutionComplete || solutionMode}>Show solution</button>
            <button type="button" className="button button-primary" onClick={loadNextPuzzle} disabled={!filteredPuzzles.length}>Next puzzle →</button>
            <button type="button" className="button button-analysis" onClick={analyzePuzzle} disabled={!currentPuzzle}>Analyze with Stockfish</button>
          </div>
          {failedCurrentPuzzle && !solved && <p className="puzzle-rating-note">A missed move has been recorded. Keep calculating—you can still solve it.</p>}
        </section>

        <aside className="side-column puzzle-side-column">
          <section className="panel filter-panel">
            <div className="panel-heading">
              <div><p className="eyebrow">TRAINING SETUP</p><h2>Classical practice</h2></div>
              <span className="settings-icon">⌖</span>
            </div>
            <label className="field-label" htmlFor="puzzle-rating-range">Rating range</label>
            <select id="puzzle-rating-range" className="select-control" value={ratingRange} onChange={(event) => setRatingRange(event.target.value)}>
              {RATING_RANGES.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
            <label className="field-label filter-label" htmlFor="puzzle-theme">Tactical theme</label>
            <select id="puzzle-theme" className="select-control" value={themeFilter} onChange={(event) => setThemeFilter(event.target.value)}>
              {THEMES.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
            <label className="field-label filter-label" htmlFor="puzzle-timer">Calculation timer</label>
            <select id="puzzle-timer" className="select-control" value={timerMode} onChange={(event) => setTimerMode(event.target.value)}>
              <option value="off">Off — classical pace</option>
              <option value="3">3-minute OTB clock</option>
              <option value="5">5-minute OTB clock</option>
            </select>
            <p className="filter-footnote">The timer restarts when you change its setting or retry a puzzle.</p>
          </section>

          <section className="panel recent-panel">
            <div className="panel-heading compact-heading">
              <h2>Solved history</h2>
              <span className="tiny-label">{training.solvedHistory.filter((item) => item.result === "solved").length} SOLVED</span>
            </div>
            {history.length ? (
              <ol className="solved-history-list">
                {history.map((item, index) => (
                  <li key={`${item.id}-${item.at}-${index}`}>
                    <span className={`history-result ${item.result === "solved" ? "solved-result" : "miss-result"}`}>
                      {item.result === "solved" ? "✓" : "✕"}
                    </span>
                    <span className="history-puzzle-id">{item.id}</span>
                    <span className="history-rating">{item.rating}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="empty-history"><span>♙</span><p>Solved and missed attempts are saved on this device.</p></div>
            )}
          </section>
          <p className="local-note"><span>◉</span> Offline dataset · progress stays on this device</p>
        </aside>
      </div>
    </main>
  );
}

export default Puzzles;
