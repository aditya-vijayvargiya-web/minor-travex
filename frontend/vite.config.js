import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: process.env.VITE_HOST || true,
    port: 5173,
    proxy: {
      '/api': { target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:5050', changeOrigin: true, timeout: 95000, proxyTimeout: 95000 },
      '/uploads': { target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:5050', changeOrigin: true, timeout: 95000, proxyTimeout: 95000 },
      '/socket.io': { target: process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:5050', changeOrigin: true, ws: true, timeout: 95000, proxyTimeout: 95000 },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react-router') || id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) return 'react';
            // GSAP is used only by the lazy V0.1 prototype; keep it out of the shared vendor chunk.
            if (id.includes('/gsap/')) return 'gsap';
            return 'vendor';
          }
        },
      },
    },
  },
});
