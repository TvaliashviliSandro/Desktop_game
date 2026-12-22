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
  resolve: {
    // recast-navigation's default entry inlines its WASM as base64 (+1.4 MB of never-used chunks in the APK):
    // point it at the build that loads the .wasm file next to it (what nav/ imports explicitly)
    alias: [{ find: /^@recast-navigation\/wasm$/, replacement: '@recast-navigation/wasm/wasm' }],
  },
  server: { host: true },
  preview: { host: true },
});
