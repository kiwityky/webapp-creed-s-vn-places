import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const API_TARGET = process.env.API_TARGET || 'http://localhost:3000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Địa điểm của tôi',
        short_name: 'Địa điểm',
        description: 'Lưu lại cửa hàng, quán ăn, điểm du lịch yêu thích khắp Việt Nam',
        lang: 'vi',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#c62828',
        background_color: '#ffffff',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: '/maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/uploads\//, /^\/tiles\//, /^\/ofm\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          // Google Maps (maps.googleapis.com, *.gstatic.com…) cố ý KHÔNG có route ở đây:
          // service worker để trình duyệt tải trực tiếp, không lưu cache (điều khoản Google + khoá API).
          {
            // Hàm được tuần tự hoá vào sw.js → không dùng biến bên ngoài
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && /^\/api\/(places|categories|provinces|tags)(\/|$)/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-data',
              networkTimeoutSeconds: 6,
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/uploads/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'uploads',
              expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/tiles/'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'map-tiles',
              expiration: { maxEntries: 800, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Bản đồ vector OpenFreeMap qua proxy /ofm (style, TileJSON, tile .pbf, sprite, font) → dùng offline vùng đã xem
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/ofm/'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'map-vector',
              expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true },
      '/uploads': { target: API_TARGET, changeOrigin: true },
      '/tiles': { target: API_TARGET, changeOrigin: true },
      '/ofm': { target: API_TARGET, changeOrigin: false },
    },
  },
  preview: {
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true },
      '/uploads': { target: API_TARGET, changeOrigin: true },
      '/tiles': { target: API_TARGET, changeOrigin: true },
      '/ofm': { target: API_TARGET, changeOrigin: false },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1000 /* maplibre-gl (~940 kB) là chunk nạp động */ },
});
