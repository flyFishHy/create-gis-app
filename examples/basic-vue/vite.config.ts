import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  build: { rolldownOptions: { input: ['index.html', 'temporal.html'] } },
});
