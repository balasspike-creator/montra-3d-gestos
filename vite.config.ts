import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 4173,
    host: 'localhost',
    allowedHosts: ['.trycloudflare.com'],
  },
  preview: {
    port: 4173,
    host: 'localhost',
    allowedHosts: ['.trycloudflare.com'],
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
});
