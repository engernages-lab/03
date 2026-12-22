import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The site is a single static page. A relative base lets the same build run at
// a domain root, in a sub-folder, or under GitHub Pages' /<repo>/ path.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
  },
});
