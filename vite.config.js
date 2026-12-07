import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { serviceWorker } from './scripts/vite-plugin-sw.js';

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker('src/pwa/sw.template.js')],
  build: { chunkSizeWarningLimit: 1500 },
  server: { host: true, port: 5173 },
});
