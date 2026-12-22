import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Allt byggs till en enda index.html som kan läggas på vilken statisk webbplats som helst.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: { target: 'es2022', outDir: process.env.VITE_DEMO ? 'dist-demo' : 'dist' },
});
