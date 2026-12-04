import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  server: { port: 5173, fs: { allow: ['..'] } },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        privacy: resolve(import.meta.dirname, 'poveritelnost.html'),
        deletion: resolve(import.meta.dirname, 'iztrivane.html'),
        rules: resolve(import.meta.dirname, 'pravila.html'),
      },
    },
  },
});
