import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

/** The API server in dev (apps/worker, `pnpm dev:worker`). */
const API_URL = process.env.ORBIT_API_URL || "http://localhost:8787";

export default defineConfig({
  define: {
    __ORBIT_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      // Registered by src/lib/appUpdate.ts, which also checks for updates on resume.
      injectRegister: false,
      workbox: {
        // Server routes must reach the worker: the offline fallback would
        // answer them with the app shell (sign-in would just reload the page).
        navigateFallbackDenylist: [/^\/auth\//, /^\/api\//, /^\/mcp/, /^\/og\//, /^\/\.well-known\//, /^\/docs\//, /^\/llms\.txt$/],
      },
      includeAssets: ["orbit-icon.png", "apple-touch-icon.png", "icons/*.png"],
      manifest: {
        name: "Orbit",
        short_name: "Orbit",
        description: "Fast, airy personal task OS for engineering leaders.",
        display: "standalone",
        // Desktop: draw under the title bar instead of showing Chrome's app frame.
        display_override: ["window-controls-overlay", "standalone"],
        background_color: "#1E1E1E",
        theme_color: "#1E1E1E",
        start_url: "/",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      // ws: live transcription (/api/v1/assistant/live) is a WebSocket.
      "/api": { target: API_URL, ws: true },
      "/auth": API_URL,
      "/mcp": API_URL,
      "/og": API_URL,
      "/.well-known": API_URL,
      "/docs": API_URL,
      "/llms.txt": API_URL,
    },
  },
});
