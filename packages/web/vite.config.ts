import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The dev server proxies API calls to the backend so the browser (which runs
// outside the sandbox) reaches the API via a relative URL. The API port can be
// overridden with VITE_API_PORT; it defaults to 4000.
const apiPort = process.env.VITE_API_PORT || '4000';
const backend = `http://localhost:${apiPort}`;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/api': backend,
      '/health': backend,
      '/metrics': backend,
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
