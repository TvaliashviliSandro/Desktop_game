import { defineConfig } from 'vite';

export default defineConfig({
  // relative paths: dist/ is loaded from file:// / capacitor://localhost inside the Android app
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
  },
  worker: { format: 'es' },
  server: { host: true },
  preview: { host: true },
});
