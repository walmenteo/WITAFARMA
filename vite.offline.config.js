import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  mode: 'offline',
  root: 'offline',
  plugins: [react()],
  base: './',
  build: {
    outDir: '../dist-offline',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        inlineDynamicImports: true
      }
    }
  }
});
