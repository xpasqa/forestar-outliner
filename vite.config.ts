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
        description: "Grow your forest of knowledge: write the trunk, grow the branches, and let AI help them grow",
        lang: "en",
        start_url: "/app/",
        scope: "/app/",
        id: "/app/",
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
        shortcuts: [{ name: "Plant a seed", short_name: "Plant", url: "/app/?add=1" }],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
        // Offline navigation inside the app falls back to the app shell; the homepage is just cached.
        navigateFallback: "/app/index.html",
        navigateFallbackAllowlist: [/^\/app\//],
        // The API is never cached: sync, auth and AI always go to the network.
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.startsWith("/api/"), handler: "NetworkOnly" }],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  // Two pages: the homepage (/) and the app (/app/).
  build: { rollupOptions: { input: { home: "index.html", app: "app/index.html" } } },
  clearScreen: false,
  server: { port: 1420, strictPort: true, proxy: api },
  preview: { port: 4173, strictPort: true, proxy: api },
});
