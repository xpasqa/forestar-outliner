import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// The Go API (docker compose). Proxied so the browser sees one origin and
// session cookies just work, in dev and in `pnpm preview`.
const api = { "/api": { target: "http://localhost:8080", changeOrigin: false } };

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt", // ask before reloading, so nobody loses what they are typing
      injectRegister: false, // registered in src/pwa.ts
      includeAssets: ["favicon.ico", "apple-touch-icon-180x180.png"],
      manifest: {
        name: "Forestar",
        short_name: "Forestar",
        description: "Grow your forest of knowledge: outline your projects, plan your todos, and let AI help them grow",
        lang: "en",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#fbfaf7",
        theme_color: "#fbfaf7",
        icons: [
          { src: "pwa-64x64.png", sizes: "64x64", type: "image/png" },
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          { src: "maskable-icon-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [{ name: "Quick add", short_name: "Add", url: "/?add=1" }],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
        navigateFallback: "/index.html",
        // The API is never cached: sync, auth and AI always go to the network.
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.startsWith("/api/"), handler: "NetworkOnly" }],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  clearScreen: false,
  server: { port: 1420, strictPort: true, proxy: api },
  preview: { port: 4173, strictPort: true, proxy: api },
});
