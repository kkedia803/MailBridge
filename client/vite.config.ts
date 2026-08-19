import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Must match the backend's PORT in server/.env. */
const API_TARGET = 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Everything under /api is proxied to the Express backend, so the browser
    // only ever talks to one origin and no CORS/cookie juggling is needed.
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true },
    },
  },
});
