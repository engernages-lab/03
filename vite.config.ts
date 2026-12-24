import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The site is a single static page. A relative base lets the same build run at
// a domain root, in a sub-folder, or under GitHub Pages' /<repo>/ path.
export default defineConfig({
  base: './',
  plugins: [react()],
  // Listen on the local network so a phone on the same Wi-Fi can open the dev
  // server (http://<computer-LAN-IP>:5173) without changing any flags.
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
  },
});
