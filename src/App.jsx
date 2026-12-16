import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";

const Puzzles = lazy(() => import("./Puzzles.jsx"));

const PIECES = {
  w: { k: "♔", q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
  b: { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};
const PROMOTIONS = ["q", "r", "b", "n"];
const PIECE_NAMES = { q: "Queen", r: "Rook", b: "Bishop", n: "Knight" };

function opposite(color) {
  return color === "w" ? "b" : "w";
}

function getPieceAt(game, square) {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  return game.board()[8 - rank][file];
}

function getSquareAtPoint(x, y) {
  const element = document.elementFromPoint(x, y)?.closest("[data-square]");
  return element?.dataset.square ?? null;
}

function App() {
  const gameRef = useRef(new Chess());
  const socketRef = useRef(null);
  const requestRef = useRef(0);
  const analysisRequestRef = useRef(null);
  const arrowDrawingRef = useRef(null);
  const [fen, setFen] = useState(gameRef.current.fen());
  const [gameId, setGameId] = useState(0);
  const [appMode, setAppMode] = useState("play");
  const [analysisSource, setAnalysisSource] = useState(null);
  const [analysisBestMove, setAnalysisBestMove] = useState("");
  const [analysisThinking, setAnalysisThinking] = useState(false);
  const [humanColor, setHumanColor] = useState("w");
  const [level, setLevel] = useState(10);
  const [orientationFlipped, setOrientationFlipped] = useState(false);
  const [confirmMoves, setConfirmMoves] = useState(false);
  const [autoQueen, setAutoQueen] = useState(false);
  const [selectedSquare, setSelectedSquare] = useState(null);
  const [drawnArrows, setDrawnArrows] = useState([]);
  const [previewArrow, setPreviewArrow] = useState(null);
  const [pendingMove, setPendingMove] = useState(null);
  const [promotionMove, setPromotionMove] = useState(null);
  const [thinking, setThinking] = useState(false);
  const [socketReady, setSocketReady] = useState(false);
  const [bridgeError, setBridgeError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [enginePath, setEnginePath] = useState("");

  const game = gameRef.current;
  const engineColor = opposite(humanColor);
  const orientation = orientationFlipped ? opposite(humanColor) : humanColor;
  const history = game.history({ verbose: true });
  const desktopEngine = window.stockfish;

  const applyEngineMove = useCallback((uci) => {
    if (!uci || uci === "(none)" || uci === "0000") return;
    try {
      const move = gameRef.current.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci.length > 4 ? { promotion: uci[4] } : {}),
      });
      if (!move) throw new Error("Stockfish returned an illegal move.");
      setFen(gameRef.current.fen());
      setSelectedSquare(null);
      setAnalysisBestMove("");
      arrowDrawingRef.current = null;
      setDrawnArrows([]);
      setPreviewArrow(null);
      setPendingMove(null);
    } catch (error) {
      setBridgeError(error.message);
    }
  }, []);

  const cancelEngine = useCallback(() => {
    requestRef.current += 1;
    analysisRequestRef.current = null;
    setAnalysisThinking(false);
    if (desktopEngine) {
      void desktopEngine.cancel().catch((error) => console.error("Could not cancel Stockfish search:", error));
    } else if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: "cancel" }));
    }
    setThinking(false);
  }, [desktopEngine]);

  useEffect(() => {
    let active = true;
    let retryTimer;

    if (window.stockfish) {
      window.stockfish
        .getStatus()
        .then((status) => {
          if (!active) return;
          setSocketReady(true);
          setEnginePath(status.path);
          setBridgeError(
            status.available
              ? ""
              : "Stockfish executable not found. Choose your local engine file in Game Settings.",
          );
        })
        .catch((error) => {
          if (!active) return;
          setBridgeError(error.message || "Could not connect to the desktop engine bridge.");
        });
      return () => {
        active = false;
      };
    }

    function connect() {
      if (!active) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      socketRef.current = socket;

      socket.onopen = () => {
        if (!active) return;
        setSocketReady(true);
        setBridgeError("");
      };
      socket.onclose = () => {
        if (!active) return;
        setSocketReady(false);
        retryTimer = window.setTimeout(connect, 1500);
      };
      socket.onerror = () => {
        if (active) setSocketReady(false);
      };
      socket.onmessage = (event) => {
        if (!active) return;
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          setBridgeError("The bridge sent an unreadable response.");
          setThinking(false);
          return;
        }

        if (message.requestId === analysisRequestRef.current) {
          analysisRequestRef.current = null;
          setAnalysisThinking(false);
          if (message.type === "error") setBridgeError(message.message || "Stockfish analysis failed.");
          else if (message.type === "bestmove") setAnalysisBestMove(message.move);
          return;
        }
        if (message.requestId !== requestRef.current) return;
        if (message.type === "error") {
          setBridgeError(message.message || "The Stockfish bridge reported an error.");
          setThinking(false);
          return;
        }
        if (message.type !== "bestmove") return;

        setThinking(false);
        applyEngineMove(message.move);
      };
    }

    connect();
    return () => {
      active = false;
      window.clearTimeout(retryTimer);
      socketRef.current?.close();
    };
  }, [applyEngineMove]);

  useEffect(() => {
    if (appMode !== "play" || !socketReady || game.isGameOver() || game.turn() !== engineColor) return;

    if (desktopEngine) {
      const requestId = ++requestRef.current;
      setBridgeError("");
      setThinking(true);
      desktopEngine
        .search({ fen, level })
        .then((result) => {
          if (requestId !== requestRef.current) return;
          setThinking(false);
          if (result?.move) applyEngineMove(result.move);
        })
        .catch((error) => {
          if (requestId !== requestRef.current) return;
          setThinking(false);
          setBridgeError(error.message || "Stockfish search failed.");
        });
      return;
    }

    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;

    const requestId = ++requestRef.current;
    setBridgeError("");
    setThinking(true);
    socket.send(JSON.stringify({ type: "search", fen, level, requestId }));
  }, [appMode, applyEngineMove, desktopEngine, enginePath, fen, gameId, humanColor, level, socketReady]);

  const chooseEngine = useCallback(async () => {
    if (!desktopEngine) return;
    try {
      const status = await desktopEngine.chooseEngine();
      setEnginePath(status.path);
      setSocketReady(true);
      setBridgeError(
        status.available
          ? ""
          : "Stockfish executable not found. Choose a valid local engine executable.",
      );
    } catch (error) {
      setBridgeError(error.message || "Could not select the Stockfish executable.");
    }
  }, [desktopEngine]);

  const openPuzzles = useCallback(() => {
    cancelEngine();
    setAppMode("puzzles");
  }, [cancelEngine]);

  const openAnalysis = useCallback(
    (source) => {
      cancelEngine();
      try {
        const analysisGame = new Chess(source.fen);
        for (const move of source.moves) {
          const result = analysisGame.move({
            from: move.slice(0, 2),
            to: move.slice(2, 4),
            ...(move.length > 4 ? { promotion: move[4] } : {}),
          });
          if (!result) throw new Error(`Could not load puzzle move ${move} into analysis.`);
        }
        gameRef.current = analysisGame;
        setFen(analysisGame.fen());
        setHumanColor(analysisGame.turn());
        setGameId((id) => id + 1);
        setAppMode("analysis");
        setAnalysisSource({ id: source.puzzleId, title: source.title });
        setAnalysisBestMove("");
        setAnalysisThinking(false);
        setBridgeError("");
      } catch (error) {
        setBridgeError(error.message);
        setAppMode("play");
      }
    },
    [cancelEngine],
  );

  const runAnalysis = useCallback(() => {
    if (!socketReady || appMode !== "analysis") return;
    cancelEngine();
    const requestId = requestRef.current;
    analysisRequestRef.current = requestId;
    setAnalysisBestMove("");
    setAnalysisThinking(true);
    setBridgeError("");

    if (desktopEngine) {
      desktopEngine
        .search({ fen: gameRef.current.fen(), level })
        .then((result) => {
          if (analysisRequestRef.current !== requestId) return;
          analysisRequestRef.current = null;
          setAnalysisThinking(false);
          setAnalysisBestMove(result?.move ?? "");
        })
        .catch((error) => {
          if (analysisRequestRef.current !== requestId) return;
          analysisRequestRef.current = null;
          setAnalysisThinking(false);
          setBridgeError(error.message || "Stockfish analysis failed.");
        });
      return;
    }

    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      analysisRequestRef.current = null;
      setAnalysisThinking(false);
      setBridgeError("The local Stockfish bridge is not connected.");
      return;
    }
    socket.send(
      JSON.stringify({
        type: "search",
        fen: gameRef.current.fen(),
        level,
        requestId,
      }),
    );
  }, [appMode, cancelEngine, desktopEngine, level, socketReady]);

  const playAnalysisSuggestion = useCallback(() => {
    if (!analysisBestMove) return;
    applyEngineMove(analysisBestMove);
    setAnalysisBestMove("");
  }, [analysisBestMove, applyEngineMove]);

  const commitMove = useCallback(
    (moveSpec) => {
      try {
        const move = gameRef.current.move(moveSpec);
        if (!move) return;
        setFen(gameRef.current.fen());
        setSelectedSquare(null);
        arrowDrawingRef.current = null;
        setDrawnArrows([]);
        setPreviewArrow(null);
        setPendingMove(null);
        setPromotionMove(null);
      } catch (error) {
        setBridgeError(error.message);
      }
    },
    [],
  );

  const submitMove = useCallback(
    (moveSpec) => {
      setSelectedSquare(null);
      if (confirmMoves) {
        setPendingMove(moveSpec);
        setPromotionMove(null);
      } else {
        commitMove(moveSpec);
      }
    },
    [commitMove, confirmMoves],
  );

  const offerMove = useCallback(
    (from, to) => {
      const options = gameRef.current
        .moves({ square: from, verbose: true })
        .filter((move) => move.to === to);
      if (!options.length) return false;

      const isPromotion = options.some((move) => move.promotion);
      if (isPromotion && !autoQueen) {
        setPromotionMove({ from, to });
        setSelectedSquare(null);
        return true;
      }
      submitMove({
        from,
        to,
        ...(isPromotion ? { promotion: "q" } : {}),
      });
      return true;
    },
    [autoQueen, submitMove],
  );

  const handleSquareClick = useCallback(
    (square) => {
      if (pendingMove || promotionMove || thinking || (appMode !== "analysis" && game.turn() !== humanColor)) return;

      const piece = getPieceAt(gameRef.current, square);
      if (selectedSquare) {
        if (offerMove(selectedSquare, square)) return;
        if (piece?.color === (appMode === "analysis" ? game.turn() : humanColor)) {
          setSelectedSquare(square);
          return;
        }
        setSelectedSquare(null);
        return;
      }
      if (piece?.color === (appMode === "analysis" ? game.turn() : humanColor)) setSelectedSquare(square);
    },
    [appMode, humanColor, offerMove, pendingMove, promotionMove, selectedSquare, thinking],
  );

  const handleDrop = useCallback(
    (event, square) => {
      event.preventDefault();
      const from = event.dataTransfer.getData("text/plain");
      if (!from || pendingMove || promotionMove || thinking || (appMode !== "analysis" && game.turn() !== humanColor)) return;
      setSelectedSquare(null);
      offerMove(from, square);
    },
    [appMode, humanColor, offerMove, pendingMove, promotionMove, thinking],
  );

  const handleArrowPointerDown = useCallback((event) => {
    if (event.button !== 2) return;
    const square = event.target.closest("[data-square]")?.dataset.square;
    if (!square) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const arrow = { pointerId: event.pointerId, from: square, to: square };
    arrowDrawingRef.current = arrow;
    setPreviewArrow(arrow);
  }, []);

  const handleArrowPointerMove = useCallback((event) => {
    const current = arrowDrawingRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const square = getSquareAtPoint(event.clientX, event.clientY);
    if (!square || square === current.to) return;

    const next = { ...current, to: square };
    arrowDrawingRef.current = next;
    setPreviewArrow(next);
  }, []);

  const finishArrow = useCallback((event, commit) => {
    const current = arrowDrawingRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const target = getSquareAtPoint(event.clientX, event.clientY);
    arrowDrawingRef.current = null;
    setPreviewArrow(null);

    if (!commit || !target || current.from === target) return;
    setDrawnArrows((arrows) => {
      const existing = arrows.findIndex(
        (arrow) => arrow.from === current.from && arrow.to === target,
      );
      if (existing >= 0) return arrows.filter((_, index) => index !== existing);
      return [...arrows, { from: current.from, to: target }];
    });
  }, []);

  const handleArrowPointerUp = useCallback(
    (event) => finishArrow(event, true),
    [finishArrow],
  );
  const handleArrowPointerCancel = useCallback(
    (event) => finishArrow(event, false),
    [finishArrow],
  );

  const startNewGame = useCallback(
    (color = humanColor) => {
      cancelEngine();
      gameRef.current = new Chess();
      setFen(gameRef.current.fen());
      setGameId((id) => id + 1);
      setAppMode("play");
      setAnalysisSource(null);
      setAnalysisBestMove("");
      setHumanColor(color);
      setOrientationFlipped(false);
      setSelectedSquare(null);
      arrowDrawingRef.current = null;
      setDrawnArrows([]);
      setPreviewArrow(null);
      setPendingMove(null);
      setPromotionMove(null);
      setBridgeError("");
    },
    [cancelEngine, humanColor],
  );

  const undoMove = useCallback(() => {
    cancelEngine();
    const currentGame = gameRef.current;
    const lastMove = currentGame.undo();
    if (!lastMove) return;
    if (
      appMode !== "analysis" &&
      lastMove.color === engineColor &&
      currentGame.turn() === engineColor &&
      currentGame.history().length > 0
    ) {
      currentGame.undo();
    }
    setFen(currentGame.fen());
    setSelectedSquare(null);
    arrowDrawingRef.current = null;
    setDrawnArrows([]);
    setPreviewArrow(null);
    setPendingMove(null);
    setPromotionMove(null);
    setBridgeError("");
  }, [appMode, cancelEngine, engineColor, humanColor]);

  const copyPgn = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(gameRef.current.pgn());
      setCopyStatus("PGN copied");
    } catch {
      setCopyStatus("Clipboard unavailable");
    }
    window.setTimeout(() => setCopyStatus(""), 2200);
  }, []);

  const legalTargets = useMemo(() => {
    if (!selectedSquare) return new Set();
    return new Set(game.moves({ square: selectedSquare, verbose: true }).map((move) => move.to));
  }, [fen, game, selectedSquare]);

  const lastMove = history.at(-1);
  const checkedKing = game.isCheck()
    ? game.board().flat().find((piece) => piece?.type === "k" && piece.color === game.turn())
        ?.square
    : null;
  const capturedByHuman = history
    .filter((move) => move.color === humanColor && move.captured)
    .map((move) => PIECES[opposite(humanColor)][move.captured]);
  const capturedByEngine = history
    .filter((move) => move.color === engineColor && move.captured)
    .map((move) => PIECES[opposite(engineColor)][move.captured]);

  let gameStatus;
  if (game.isCheckmate()) {
    gameStatus = `Checkmate — ${game.turn() === humanColor ? "Stockfish wins" : "You win"}`;
  } else if (game.isStalemate()) {
    gameStatus = "Draw by stalemate";
  } else if (game.isDraw()) {
    gameStatus = "Draw";
  } else if (appMode === "analysis" && analysisThinking) {
    gameStatus = "Stockfish 19 is analyzing...";
  } else if (thinking) {
    gameStatus = "Stockfish 19 is thinking...";
  } else if (game.isCheck()) {
    gameStatus =
      appMode === "analysis"
        ? `${game.turn() === "w" ? "White" : "Black"} is in check`
        : game.turn() === humanColor
          ? "You are in check"
          : "Stockfish is in check";
  } else if (appMode === "analysis") {
    gameStatus = `${game.turn() === "w" ? "White" : "Black"} to move in analysis`;
  } else {
    gameStatus = game.turn() === humanColor ? "Your move" : "Stockfish to move";
  }

  const files = orientation === "w" ? "abcdefgh".split("") : "hgfedcba".split("");
  const ranks = orientation === "w" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const visibleArrows =
    previewArrow && previewArrow.from !== previewArrow.to
      ? [...drawnArrows, previewArrow]
      : drawnArrows;
  const inputLocked =
    thinking ||
    (appMode === "analysis" && analysisThinking) ||
    (appMode !== "analysis" && game.turn() !== humanColor) ||
    game.isGameOver() ||
    Boolean(pendingMove) ||
    Boolean(promotionMove);

  if (appMode === "puzzles") {
    return (
      <Suspense fallback={<main className="app-shell">Loading puzzle training…</main>}>
        <Puzzles onBack={() => setAppMode("play")} onAnalyze={openAnalysis} />
      </Suspense>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Knightfall Chess Trainer home">
          <span className="brand-mark">♞</span>
          <span>Knightfall <span className="brand-light">Chess Trainer</span></span>
        </a>
        <nav className="mode-tabs" aria-label="Game mode">
          <button type="button" className={`mode-tab ${appMode === "play" ? "active" : ""}`} onClick={() => setAppMode("play")}>Play</button>
          <button type="button" className="mode-tab" onClick={openPuzzles}>Puzzles</button>
          {appMode === "analysis" && <button type="button" className="mode-tab active">Analysis</button>}
        </nav>
        <div className="engine-pill">
          <span className={`connection-dot ${socketReady ? "online" : ""}`} />
          {socketReady ? "Local engine connected" : "Connecting to local engine"}
        </div>
      </header>

      <div className="layout">
        <section className="play-column">
          <div className="game-heading">
            <div>
              <p className="eyebrow">{appMode === "analysis" ? "STOCKFISH 19 ANALYSIS BOARD" : "YOUR PRIVATE CHESS ROOM"}</p>
              <h1>{appMode === "analysis" ? "Explore the position." : "One board. One worthy opponent."}</h1>
              <p className="subheading">{appMode === "analysis" ? "Play either side and request a Stockfish recommendation at any point." : "Play offline against your local Stockfish 19 engine."}</p>
            </div>
            <button
              type="button"
              className="icon-button flip-button"
              onClick={() => setOrientationFlipped((flipped) => !flipped)}
              aria-label="Flip board"
              title="Flip board"
            >
              ↻ <span>Flip</span>
            </button>
          </div>

          <div className="board-frame">
            <div className="opponent-bar player-bar">
              <div className="avatar engine-avatar">♟</div>
              <div className="player-name">
                <strong>{appMode === "analysis" ? "Position" : "Stockfish 19"}</strong>
                <span>{appMode === "analysis" ? `${game.turn() === "w" ? "White" : "Black"} to move` : `Level ${level} · ${engineColor === "w" ? "White" : "Black"}`}</span>
              </div>
              <span className={`turn-indicator ${thinking ? "turn-active" : ""}`}>
                {thinking || analysisThinking ? <span className="thinking-dots"><i /><i /><i /></span> : appMode === "analysis" ? "ANALYSIS" : "ENGINE"}
              </span>
            </div>

            <div className="board-wrap">
              <div
                className="chessboard"
                role="grid"
                aria-label="Chess board"
                onPointerDown={handleArrowPointerDown}
                onPointerMove={handleArrowPointerMove}
                onPointerUp={handleArrowPointerUp}
                onPointerCancel={handleArrowPointerCancel}
                onContextMenu={(event) => event.preventDefault()}
              >
                {ranks.map((rank) =>
                  files.map((file) => {
                    const square = `${file}${rank}`;
                    const piece = getPieceAt(game, square);
                    const isLight = (file.charCodeAt(0) - 97 + rank) % 2 === 0;
                    const isLegalTarget = legalTargets.has(square);
                    const isLastMove = lastMove?.from === square || lastMove?.to === square;
                    const isPending = pendingMove?.from === square || pendingMove?.to === square;
                    const classes = [
                      "square",
                      isLight ? "light-square" : "dark-square",
                      selectedSquare === square ? "selected-square" : "",
                      isLegalTarget ? "legal-target" : "",
                      isLastMove ? "last-move-square" : "",
                      isPending ? "pending-square" : "",
                      checkedKing === square ? "check-square" : "",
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
                        aria-pressed={selectedSquare === square}
                        disabled={inputLocked}
                        onClick={() => handleSquareClick(square)}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => handleDrop(event, square)}
                        onDragStart={(event) => {
                          if (!piece || piece.color !== (appMode === "analysis" ? game.turn() : humanColor) || inputLocked) {
                            event.preventDefault();
                            return;
                          }
                          event.dataTransfer.setData("text/plain", square);
                          event.dataTransfer.effectAllowed = "move";
                          setSelectedSquare(square);
                        }}
                        draggable={Boolean(piece && piece.color === (appMode === "analysis" ? game.turn() : humanColor) && !inputLocked)}
                      >
                        {file === files[0] && <span className="coordinate rank-coordinate">{rank}</span>}
                        {rank === ranks[ranks.length - 1] && (
                          <span className="coordinate file-coordinate">{file}</span>
                        )}
                        {piece && (
                          <span className={`chess-piece ${piece.color === "w" ? "white-piece" : "black-piece"}`}>
                            {PIECES[piece.color][piece.type]}
                          </span>
                        )}
                      </button>
                    );
                  }),
                )}
                {visibleArrows.length > 0 && (
                  <svg
                    className="move-arrows"
                    viewBox="0 0 800 800"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <defs>
                      <marker
                        id="legal-move-arrowhead"
                        viewBox="0 0 10 10"
                        refX="9"
                        refY="5"
                        markerWidth="36"
                        markerHeight="36"
                        orient="auto"
                        markerUnits="userSpaceOnUse"
                      >
                        <path d="M 0 0 L 10 5 L 0 10 z" fill="#f2a521" />
                      </marker>
                    </defs>
                    {visibleArrows.map((arrow, index) => {
                      const sourceColumn = files.indexOf(arrow.from[0]);
                      const sourceRow = ranks.indexOf(Number(arrow.from[1]));
                      const targetColumn = files.indexOf(arrow.to[0]);
                      const targetRow = ranks.indexOf(Number(arrow.to[1]));
                      return (
                        <line
                          key={`${arrow.from}-${arrow.to}-${index}`}
                          x1={(sourceColumn + 0.5) * 100}
                          y1={(sourceRow + 0.5) * 100}
                          x2={(targetColumn + 0.5) * 100}
                          y2={(targetRow + 0.5) * 100}
                          markerEnd="url(#legal-move-arrowhead)"
                        />
                      );
                    })}
                  </svg>
                )}
              </div>
            </div>

            <div className="opponent-bar player-bar bottom-player">
              <div className="avatar human-avatar">{appMode === "analysis" ? (game.turn() === "w" ? "♙" : "♟") : humanColor === "w" ? "♙" : "♟"}</div>
              <div className="player-name">
                <strong>{appMode === "analysis" ? "Next to move" : "You"}</strong>
                <span>{appMode === "analysis" ? `${game.turn() === "w" ? "White" : "Black"} to play` : humanColor === "w" ? "White" : "Black"}</span>
              </div>
              <span className={`turn-indicator ${!game.isGameOver() && (appMode === "analysis" || game.turn() === humanColor) ? "turn-active" : ""}`}>
                {!game.isGameOver() && (appMode === "analysis" || game.turn() === humanColor) ? appMode === "analysis" ? "READY" : "YOUR TURN" : ""}
              </span>
            </div>
          </div>

          <div className="status-line" aria-live="polite">
            <span className={thinking ? "status-pulse" : "status-mark"}>{thinking ? "●" : "◆"}</span>
            <span>{gameStatus}</span>
            <span className="annotation-hint">Right-click + drag to draw an arrow</span>
          </div>
          {bridgeError && (
            <div className="error-banner" role="alert">
              <strong>Engine error</strong>
              <span>{bridgeError}</span>
            </div>
          )}
          {!socketReady && !bridgeError && (
            <div className="info-banner">
              Start the local bridge with <code>npm run dev</code> from the project folder.
            </div>
          )}
          {pendingMove && (
            <div className="decision-panel">
              <div>
                <strong>Confirm your move?</strong>
                <span>{pendingMove.from} → {pendingMove.to}{pendingMove.promotion ? ` = ${pendingMove.promotion.toUpperCase()}` : ""}</span>
              </div>
              <div className="decision-actions">
                <button className="button button-muted" onClick={() => { setPendingMove(null); setSelectedSquare(null); }}>Cancel</button>
                <button className="button button-primary" onClick={() => commitMove(pendingMove)}>Confirm move</button>
              </div>
            </div>
          )}
          {promotionMove && (
            <div className="decision-panel promotion-panel">
              <div>
                <strong>Choose a promotion</strong>
                <span>Pick the piece for your pawn.</span>
              </div>
              <div className="promotion-options">
                {PROMOTIONS.map((piece) => (
                  <button
                    type="button"
                    className="promotion-choice"
                    key={piece}
                    aria-label={`Promote to ${PIECE_NAMES[piece]}`}
                    onClick={() =>
                      submitMove({ ...promotionMove, promotion: piece })
                    }
                  >
                    <span>{PIECES[appMode === "analysis" ? game.turn() : humanColor][piece]}</span>
                    <small>{PIECE_NAMES[piece]}</small>
                  </button>
                ))}
                <button
                  type="button"
                  className="button button-muted"
                  onClick={() => setPromotionMove(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>

        <aside className="side-column">
          <section className="panel settings-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">GAME SETTINGS</p>
                <h2>Make it yours</h2>
              </div>
              <span className="settings-icon">⚙</span>
            </div>

            <label className="field-label" htmlFor="side-select">Play as</label>
            <select
              id="side-select"
              value={humanColor}
              onChange={(event) => startNewGame(event.target.value)}
              className="select-control"
            >
              <option value="w">White — move first</option>
              <option value="b">Black</option>
            </select>

            <div className="level-heading">
              <label className="field-label" htmlFor="level-slider">Engine difficulty</label>
              <span className="level-value">{level}<small> / 20</small></span>
            </div>
            <input
              id="level-slider"
              className="level-slider"
              type="range"
              min="1"
              max="20"
              step="1"
              value={level}
              onChange={(event) => setLevel(Number(event.target.value))}
              style={{ "--range-progress": `${((level - 1) / 19) * 100}%` }}
            />
            <div className="range-labels"><span>Casual</span><span>Grandmaster</span></div>

            {desktopEngine && (
              <div className="engine-path-row">
                <div className="engine-path-copy">
                  <strong>Stockfish executable</strong>
                  <small title={enginePath}>
                    {enginePath ? enginePath.split(/[\\/]/).pop() : "Checking engine path…"}
                  </small>
                </div>
                <button type="button" className="choose-engine-button" onClick={chooseEngine}>
                  Choose…
                </button>
              </div>
            )}

            <div className="toggle-list">
              <label className="toggle-row">
                <span><strong>Move confirmation</strong><small>Review before committing</small></span>
                <input type="checkbox" checked={confirmMoves} onChange={(event) => setConfirmMoves(event.target.checked)} />
                <span className="toggle-switch" aria-hidden="true" />
              </label>
              <label className="toggle-row">
                <span><strong>Auto-queen</strong><small>Promote pawns to a queen</small></span>
                <input type="checkbox" checked={autoQueen} onChange={(event) => setAutoQueen(event.target.checked)} />
                <span className="toggle-switch" aria-hidden="true" />
              </label>
            </div>

            <div className="button-row">
              <button type="button" className="button button-primary new-game-button" onClick={() => startNewGame()}>
                <span>＋</span> New game
              </button>
              <button
                type="button"
                className="button button-muted undo-button"
                onClick={undoMove}
                disabled={!history.length}
                title="Undo the last turn"
              >
                ↶ <span>Undo</span>
              </button>
            </div>
          </section>

          {appMode === "analysis" && (
            <section className="panel analysis-panel">
              <div className="panel-heading compact-heading">
                <h2>Puzzle position</h2>
                <span className="tiny-label">{analysisSource?.id ?? "ANALYSIS"}</span>
              </div>
              <p className="analysis-objective">{analysisSource?.title ?? "Explore this position and compare candidate moves."}</p>
              <button type="button" className="button button-primary analysis-run-button" onClick={runAnalysis} disabled={!socketReady || analysisThinking}>
                {analysisThinking ? "Stockfish is calculating…" : "Find best move"}
              </button>
              {analysisBestMove && analysisBestMove !== "(none)" && (
                <div className="analysis-result" role="status">
                  <span>Engine suggestion</span>
                  <strong>{analysisBestMove.slice(0, 2)} → {analysisBestMove.slice(2, 4)}{analysisBestMove.length > 4 ? ` = ${analysisBestMove[4].toUpperCase()}` : ""}</strong>
                  <button type="button" className="button button-muted" onClick={playAnalysisSuggestion}>Play suggestion</button>
                </div>
              )}
            </section>
          )}

          <section className="panel captured-panel">
            <div className="panel-heading compact-heading">
              <h2>Captured pieces</h2>
              <span className="tiny-label">TAKEN</span>
            </div>
            <div className="captured-row">
              <span className="captured-side">{appMode === "analysis" ? (humanColor === "w" ? "White" : "Black") : "You"}</span>
              <span className="captured-icons">{capturedByHuman.map((piece, index) => <i key={index}>{piece}</i>)}</span>
              <span className="captured-count">{capturedByHuman.length || "—"}</span>
            </div>
            <div className="captured-row">
              <span className="captured-side">{appMode === "analysis" ? (engineColor === "w" ? "White" : "Black") : "Engine"}</span>
              <span className="captured-icons">{capturedByEngine.map((piece, index) => <i key={index}>{piece}</i>)}</span>
              <span className="captured-count">{capturedByEngine.length || "—"}</span>
            </div>
          </section>

          <section className="panel history-panel">
            <div className="panel-heading compact-heading">
              <h2>Move history</h2>
              <div className="history-tools">
                {copyStatus && <span className="copy-status" role="status">{copyStatus}</span>}
                <button type="button" className="copy-button" onClick={copyPgn} disabled={!history.length}>Copy PGN</button>
                <span className="tiny-label">{history.length} PLY</span>
              </div>
            </div>
            {history.length ? (
              <ol className="move-list">
                {Array.from({ length: Math.ceil(history.length / 2) }, (_, index) => {
                  const whiteMove = history[index * 2];
                  const blackMove = history[index * 2 + 1];
                  return (
                    <li key={index} className={index === Math.ceil(history.length / 2) - 1 ? "latest-move" : ""}>
                      <span className="move-number">{index + 1}.</span>
                      <span className={whiteMove?.color === humanColor ? "human-san" : ""}>{whiteMove?.san}</span>
                      <span className={blackMove?.color === humanColor ? "human-san" : ""}>{blackMove?.san ?? "…"}</span>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="empty-history">
                <span>♙</span>
                <p>Your moves will appear here.</p>
              </div>
            )}
          </section>
          <p className="local-note"><span>◉</span> Your game stays on this device.</p>
        </aside>
      </div>
      <footer className="footer-note">POWERED BY YOUR LOCAL STOCKFISH ENGINE <span>·</span> NO ACCOUNT, NO CLOUD</footer>
    </main>
  );
}

export default App;
