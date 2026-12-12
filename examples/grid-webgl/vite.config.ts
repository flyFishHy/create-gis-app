import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        temporal: fileURLToPath(new URL('./temporal.html', import.meta.url)),
        demo: fileURLToPath(new URL('./index.html', import.meta.url)),
        renderer: fileURLToPath(new URL('./renderer.html', import.meta.url)),
        benchmark: fileURLToPath(new URL('./benchmark.html', import.meta.url)),
      },
    },
  },
});
