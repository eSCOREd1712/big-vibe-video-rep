import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

// Порт backend'а для проксирования /api в dev-режиме.
const BACKEND_PORT = process.env.BACKEND_PORT || 4000;

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // true === 0.0.0.0: сервер доступен из локальной сети, HMR работает при
    // открытии сайта по IP (Vite сам подставляет адрес в websocket).
    host: true,
    port: 3000,
    proxy: {
      // в dev все запросы /api уходят на нативный Node-сервер (порт 4000)
      '/api': {
        target: `http://127.0.0.1:${BACKEND_PORT}`,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: true,
    port: 3000,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${BACKEND_PORT}`,
        changeOrigin: true,
      },
    },
  },
});
