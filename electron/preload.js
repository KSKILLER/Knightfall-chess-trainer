const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld(
  "stockfish",
  Object.freeze({
    getStatus: () => ipcRenderer.invoke("stockfish:status"),
    chooseEngine: () => ipcRenderer.invoke("stockfish:choose-engine"),
    loadPuzzles: () => ipcRenderer.invoke("puzzles:load"),
    search: (request) => ipcRenderer.invoke("stockfish:search", request),
    cancel: () => ipcRenderer.invoke("stockfish:cancel"),
  }),
);
