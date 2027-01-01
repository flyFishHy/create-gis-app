import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

const root = new URL('.', import.meta.url);

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@gis-kit/gis-core': fileURLToPath(new URL('./packages/core/src/index.ts', root)),
      '@gis-kit/temporal-core': fileURLToPath(
        new URL('./packages/temporal-core/src/index.ts', root)
      ),
      '@gis-kit/adapter-ol': fileURLToPath(new URL('./packages/adapter-ol/src/index.ts', root)),
      '@gis-kit/ol-extensions': fileURLToPath(
        new URL('./packages/ol-extensions/src/index.ts', root)
      ),
      '@gis-kit/ol-extensions-plugins': fileURLToPath(
        new URL('./packages/ol-extensions-plugins/src/index.ts', root)
      ),
      '@gis-kit/spatial-analysis/worker': fileURLToPath(
        new URL('./packages/spatial-analysis/src/worker/index.ts', root)
      ),
      '@gis-kit/spatial-analysis': fileURLToPath(
        new URL('./packages/spatial-analysis/src/index.ts', root)
      ),
      '@gis-kit/thematic': fileURLToPath(
        new URL('./packages/geojson-style-kit/src/index.ts', root)
      ),
      '@gis-kit/ui-vue': fileURLToPath(new URL('./packages/ui-vue/src/index.ts', root)),
      '@gis-kit/ol-vue': fileURLToPath(new URL('./packages/ol-vue/src/index.ts', root)),
    },
  },
  test: {
    include: ['packages/**/test/**/*.test.ts'],
    environment: 'jsdom',
    restoreMocks: true,
    clearMocks: true,
    mockReset: true,
    testTimeout: 10_000,
  },
});
