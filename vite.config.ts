import { defineConfig } from 'vite';
import { rundotGameLibrariesPlugin, rundotMultiplayerPlugin } from "@series-inc/rundot-game-sdk/vite";

// CDN assets in cdn/ folder are automatically served in dev mode

// The RUN multiplayer helper binds independently of Vite's HTTP port.
const snowWorktree = /[\\/]game-snow$/i.test(process.cwd());

export default defineConfig({
  plugins: [rundotGameLibrariesPlugin(), rundotMultiplayerPlugin({ devPort: snowWorktree ? 9003 : 9001 })],
  base: "./",
  server: {
    ...(snowWorktree ? { port: 5192, strictPort: true } : {}),
    allowedHosts: true,
    // The Python ML lab (ml/, with a ~42k-file .venv) is not part of the game; don't watch it.
    watch: {
      ignored: ["**/ml/**"],
    },
  },
  // Vite uses esbuild both for transforms and (in dev) dependency prebundling.
  // RUN.game SDK includes top-level await, so we must target an environment that supports it.
  esbuild: {
    target: "es2022",
  },
  optimizeDeps: {
    // Only the game page is a dependency-scan entry; ml/.venv contains unrelated .html files.
    entries: ["index.html"],
    esbuildOptions: {
      target: "es2022",
    },
  },
  build: {
    target: "es2022", // Support top-level await for embedded libraries
    rollupOptions: {
      output: {
        manualChunks: {
          phaser: ["phaser"],
        },
      },
    },
  },
});
