import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the Vite server proxies /api to Express, so the browser sees one origin —
// the same shape as production (docs/ARCHITECTURE.md §1).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:3000',
        changeOrigin: false,
      },
    },
  },
  build: {
    // Express serves dist/ to everyone, so source maps would publish the original source code.
    // For a local debugging build: `npx vite build --sourcemap` in apps/web.
    sourcemap: false,
  },
});
