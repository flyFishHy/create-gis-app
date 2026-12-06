import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { PerformanceObserver } from 'node:perf_hooks';
import { setImmediate } from 'node:timers';
import { build, createServer, preview } from 'vite';
import vue from '@vitejs/plugin-vue';

const fixture = fileURLToPath(new URL('.', import.meta.url));
const repo = new URL('../../../', import.meta.url);
const resolve = (relative) => fileURLToPath(new URL(relative, repo));
const label = process.argv.find((argument) => argument.startsWith('--label='))?.slice(8);
if (label !== undefined && !/^[a-z0-9][a-z0-9-]{0,30}$/.test(label)) {
  throw new Error('Use a sample label of up to 31 lowercase letters, digits, and hyphens.');
}
const defaultVariant = process.argv.includes('--after')
  ? 'after'
  : process.argv.includes('--experiment')
    ? 'experiment'
    : 'before';
const variant = label ?? defaultVariant;
const portOption = process.argv.find((argument) => argument.startsWith('--port='));
const port = Number(
  portOption?.slice(7) ?? { before: 4194, experiment: 4195, after: 4196 }[defaultVariant]
);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Use a valid preview port.');
const samples = resolve('.workflow/runs/003-performance-finish/dist');
const metrics = JSON.stringify(fixture.replaceAll('\\', '/') + 'metrics.mjs');
const aliases = {
  '@gis-kit/gis-core': resolve('packages/core/src/index.ts'),
  '@gis-kit/adapter-ol': resolve('packages/adapter-ol/src/index.ts'),
  '@gis-kit/ui-vue': resolve('packages/ui-vue/src/index.ts'),
  '@gis-kit/thematic': resolve('packages/geojson-style-kit/src/index.ts'),
  '@gis-kit/ol-extensions-plugins': resolve('packages/ol-extensions-plugins/src/index.ts'),
  '@gis-kit/ol-extensions': resolve('packages/ol-extensions/src/index.ts'),
};
const config = {
  configFile: false,
  root: fixture,
  resolve: { alias: aliases },
  plugins: [
    vue(),
    {
      name: 'performance-instrumentation',
      enforce: 'pre',
      configurePreviewServer(server) {
        server.middlewares.use('/__samples', async (request, response) => {
          try {
            if (request.method !== 'POST') {
              response.statusCode = 405;
              return;
            }
            let raw = '';
            for await (const chunk of request) raw += chunk;
            const { suite } = JSON.parse(raw);
            if (
              ![
                'workspace',
                'thematic',
                'worker',
                'transfer',
                'snapshot',
                'view',
                'sector',
                'sector-worker',
                'pointer',
                'pointer-pressure',
              ].includes(suite)
            ) {
              response.statusCode = 400;
              return;
            }
            await mkdir(samples, { recursive: true });
            await writeFile(samples + '/' + variant + '-' + suite + '.json', raw, { flag: 'wx' });
            response.statusCode = 201;
          } catch (cause) {
            response.statusCode = cause.code === 'EEXIST' ? 409 : 500;
          } finally {
            response.end();
          }
        });
      },
      transform(code, id) {
        if (id.endsWith('/components/thematic-legend-rules.ts')) {
          return (
            'import { track } from ' +
            metrics +
            ';\nexport { convertRules as convertForProbe };\n' +
            code
              .replace(
                'const result = generateLegendFromValues(observations, {',
                "const result = track('algorithm', () => generateLegendFromValues(observations, {"
              )
              .replace('    colors,\n  });', '    colors,\n  }));')
              .replace(
                'convertRules(result.legend, draft, prior, nextId)',
                "track('conversion', () => convertRules(result.legend, draft, prior, nextId))"
              )
          );
        }
        if (id.endsWith('/workspace/workspace-persistence.ts')) {
          const expression = 'JSON.stringify(captureWorkspaceConfig(runtime, options))';
          if (!code.includes(expression)) {
            throw new Error('Workspace final serialization probe no longer matches the source.');
          }
          return (
            'import { track } from ' +
            metrics +
            ';\n' +
            code.replaceAll(
              expression,
              "track('serialize', () => JSON.stringify(track('capture', () => captureWorkspaceConfig(runtime, options))))"
            )
          );
        }
      },
    },
  ],
  preview: {
    host: '127.0.0.1',
    port,
    strictPort: true,
  },
};
if (process.argv.includes('--snapshot-node')) {
  globalThis.PerformanceObserver = PerformanceObserver;
  globalThis.requestAnimationFrame = (callback) =>
    setImmediate(() => callback(globalThis.performance.now()));
  const destination = samples + '/' + variant + '-snapshot-node.jsonl';
  await mkdir(samples, { recursive: true });
  await writeFile(destination, '', { flag: 'wx' });
  const server = await createServer(config);
  try {
    const { snapshot } = await server.ssrLoadModule('/snapshot.mjs');
    await snapshot(
      (label) => process.stdout.write(label + '\n'),
      (results) => appendFile(destination, JSON.stringify(results) + '\n')
    );
  } finally {
    await server.close();
  }
} else if (process.argv.includes('--build')) {
  await build(config);
} else {
  const server = await preview(config);
  server.printUrls();
}
