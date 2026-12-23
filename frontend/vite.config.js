import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const commitSha = String(process.env.VERCEL_GIT_COMMIT_SHA || process.env.RENDER_GIT_COMMIT || '').trim();
const deploymentId = String(
  process.env.VERCEL_DEPLOYMENT_ID
  || (commitSha ? commitSha.slice(0, 12) : 'local')
).trim();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version || '1.0.0'),
    'import.meta.env.VITE_API_VERSION': JSON.stringify('v1'),
    'import.meta.env.VITE_DEPLOYMENT_ID': JSON.stringify(deploymentId),
    'import.meta.env.VITE_COMMIT_SHA': JSON.stringify(commitSha),
  },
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
    emptyOutDir: true,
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
