import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const { PORT = "3001" } = loadEnv(mode, process.cwd(), "");

  return {
    base: "./",
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      watch: {
        ignored: ["**/release/**"],
      },
      proxy: {
        "/ws": {
          target: `ws://127.0.0.1:${PORT}`,
          ws: true,
        },
        "/health": `http://127.0.0.1:${PORT}`,
      },
    },
  };
});
