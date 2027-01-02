import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { awaitBrowser, serveGridDist, withChrome } from '../../grid-webgl/test/chromium.mjs';
import { batches, seed } from './temporal-fixture.mjs';

const { values } = parseArgs({
  options: {
    chrome: { type: 'string' },
    output: { type: 'string' },
    quick: { type: 'boolean' },
    dpr: { type: 'string' },
    rounds: { type: 'string' },
    cases: { type: 'string' },
  },
});
const rounds = Number(values.rounds ?? (values.quick ? 1 : 3));
const dprs = values.dpr ? [Number(values.dpr)] : values.quick ? [1] : [1, 2];
const cases = (values.cases ?? 'attributes,1,10,60,stress').split(',');
assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && dprs.every((n) => [1, 2].includes(n)));
assert.ok(cases.every((c) => ['attributes', '1', '10', '60', 'stress'].includes(c)));
const warmup = values.quick ? 0.3 : 5;
const seconds = values.quick ? 1.5 : 30;
const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const output = resolve(
  values.output ?? file('../../../.workflow/temporal-' + Date.now() + '.jsonl')
);
await mkdir(dirname(output), { recursive: true });
const bundle = await build({
  root: file('../'),
  configFile: false,
  logLevel: 'error',
  resolve: { alias: { '@gis-kit/temporal-core': file('./temporal-index.mjs') } },
  build: { write: false, minify: false, rolldownOptions: { input: file('./temporal-page.mjs') } },
});
const assets = new Map(bundle.output.map((asset) => ['/' + asset.fileName, asset]));
const entry = bundle.output.find((asset) => asset.isEntry).fileName;
const style = bundle.output.find((asset) => asset.fileName.endsWith('.css')).fileName;
let requests = 0;
const server = await serveGridDist(async (url, req, res) => {
  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    res.end(
      `<!DOCTYPE html><meta charset="utf-8"><link rel="stylesheet" href="/${style}"><div style="position:fixed;inset:0" id="map"></div><script type="module" src="/${entry}"></script>`
    );
  } else if (['/tracks.json', '/attributes.json'].includes(url.pathname)) {
    requests++;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    let separator = '[';
    for (const batch of batches(url.pathname === '/attributes.json')) {
      if (!res.write(separator + batch)) await once(res, 'drain');
      separator = ',';
    }
    res.end(']');
  } else {
    const asset = assets.get(url.pathname);
    if (asset) {
      res.writeHead(200, {
        'Content-Type': asset.type === 'chunk' ? 'text/javascript' : 'text/css',
      });
      res.end(asset.code ?? asset.source);
    } else res.writeHead(404).end();
  }
  return true;
});
const system = {
  seed,
  os: os.platform() + ' ' + os.release(),
  cpu: os.cpus()[0].model,
  threads: os.cpus().length,
  memoryGB: os.totalmem() / 2 ** 30,
  node: process.version,
};
process.stdout.write('Metrics: ' + output + '\n');
try {
  for (const dpr of dprs) {
    for (let round = 1; round <= rounds; round++) {
      for (const name of cases) {
        requests = 0;
        const kind = name === 'attributes' || name === 'stress' ? name : 'mixed';
        const options = { kind, speed: kind === 'mixed' ? Number(name) : 1, seconds, warmup };
        await withChrome(server.origin, values, async (client) => {
          await client.send('Emulation.setDeviceMetricsOverride', {
            width: 1280,
            height: 720,
            deviceScaleFactor: dpr,
            mobile: false,
          });
          await awaitBrowser(client, 'runTemporal');
          const result = await client.evaluate('runTemporal(' + JSON.stringify(options) + ')');
          assert.deepEqual(client.exceptions, []);
          assert.equal(requests, 1);
          assert.equal(result.dpr, dpr);
          assert.deepEqual(result.viewport, [1280, 720]);
          const { product } = await client.send('Browser.getVersion');
          const record = { ...system, product, round, warmup, requests, ...result };
          await appendFile(output, JSON.stringify(record) + '\n');
          process.stdout.write(
            [
              dpr,
              round,
              name,
              result.compileMs[0].toFixed(1),
              JSON.stringify(result.totalMs ?? result.seekMs),
            ].join(' ') + '\n'
          );
        });
      }
    }
  }
} finally {
  server.close();
}
