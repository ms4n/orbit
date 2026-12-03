import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      workbox: {
        // Server routes must reach the worker: the offline fallback would
        // answer them with the app shell (sign-in would just reload the page).
        navigateFallbackDenylist: [/^\/auth\//, /^\/api\//, /^\/mcp/, /^\/\.well-known\//],
      },
      includeAssets: ["orbit-icon.png", "apple-touch-icon.png", "icons/*.png"],
      manifest: {
        name: "Orbit — Personal Task OS",
        short_name: "Orbit",
        description: "Fast, airy personal task OS for engineering leaders.",
        display: "standalone",
        // Desktop: draw under the title bar instead of showing Chrome's app frame.
        display_override: ["window-controls-overlay", "standalone"],
        background_color: "#F5F5F7",
        theme_color: "#F5F5F7",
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
      "/api": { target: "http://localhost:8787", ws: true },
      "/auth": "http://localhost:8787",
    },
  },
});
