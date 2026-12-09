import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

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
    port: 3001,
  },
  preview: {
    host: true,
    port: 3001,
  },
});
