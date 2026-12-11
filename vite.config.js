import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // Dev server on 8033 (the app's usual URL). Safe now that Docker isn't using
    // this port; the API is proxied to the backend on 8032 below. If you ever run
    // the Docker container again (also 8033), stop one before starting the other.
    port: 8033,
    strictPort: true,
    // Never let the browser cache dev assets — this is what caused "my CSS/JS
    // changes don't show up" repeatedly. With no-store, every reload is fresh.
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
    // 127.0.0.1 (IPv4) on purpose: the API binds 0.0.0.0, and `localhost` can
    // resolve to ::1 — which is THIS dev server — turning the proxy into a loop.
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8032',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://127.0.0.1:8032',
        changeOrigin: true,
      },
    },
  },
});
