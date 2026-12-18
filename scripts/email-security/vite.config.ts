import path from "node:path";
import { defineConfig } from "vite";

// Test-only entry point: neither artifact builds nor authenticated routes include it.
export default defineConfig({
  root: path.join(import.meta.dirname, "fixture"),
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "../../artifacts/outlook-addin/src"),
    },
    dedupe: ["react", "react-dom"],
  },
  server: {
    host: "127.0.0.1",
    port: 5198,
    strictPort: true,
    hmr: false,
    fs: { allow: [path.resolve(import.meta.dirname, "../..")] },
  },
});
