import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths required for CrazyGames subpath iframe hosting.
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
  },
});
