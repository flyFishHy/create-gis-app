import { Buffer } from 'node:buffer';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  distributions,
  fixture,
  grid,
  seed,
  sizes,
} from '../../../packages/spatial-analysis/test/fixture.mjs';

const { values } = parseArgs({
  options: {
    benchmark: { type: 'boolean' },
    serve: { type: 'boolean' },
    size: { type: 'string' },
    distribution: { type: 'string' },
    port: { type: 'string', default: '4179' },
    chrome: { type: 'string' },
    screenshot: { type: 'string' },
  },
});
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const servedWorkers = new Set();
let heldRequest;
let fixtureCache;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

function dataset(url) {
  const size = Number(url.searchParams.get('size'));
  const distribution = url.searchParams.get('distribution');
  if (!sizes.includes(size) || !distributions.includes(distribution)) return undefined;
  const key = size + ':' + distribution;
  if (fixtureCache?.key !== key) {
    const content = Buffer.from(JSON.stringify(fixture(size, distribution, true).input.data));
    fixtureCache = { key, content };
  }
  return fixtureCache.content;
}

async function serve(request, response) {
  const url = new URL(request.url, 'http://127.0.0.1');
  switch (basename(url.pathname)) {
    case 'held.geojson':
      heldRequest?.({
        url: url.pathname + url.search,
        destination: request.headers['sec-fetch-dest'],
      });
      return;
    case 'bad.geojson':
      response.writeHead(200, { 'Content-Type': 'application/json' }).end('{bad');
      return;
    case 'network.geojson':
      response.destroy();
      return;
    case 'fixture.geojson': {
      const content = dataset(url);
      if (content) {
        response
          .writeHead(200, { 'Content-Type': 'application/geo+json', 'Cache-Control': 'no-store' })
          .end(content);
        return;
      }
      break;
    }
  }
  const relative = url.pathname.replace(/^\/preview\//, '').replace(/^\/+/, '');
  const path = resolve(dist, relative || 'index.html');
  if (!path.startsWith(resolve(dist) + sep)) throw new Error('Invalid path');
  const bytes = await readFile(path);
  if (basename(path).startsWith('grid.worker-')) servedWorkers.add(url.pathname);
  response
    .writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' })
    .end(bytes);
}

async function devToolsTarget(profile, child, browserOrigin) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (child.exitCode !== null)
      throw new Error('Chrome exited before opening the DevTools endpoint: ' + child.exitCode);
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
      const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      const page = targets.find(
        ({ type, url }) => type === 'page' && url.startsWith(browserOrigin)
      );
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch (error) {
      if (error.code && error.code !== 'ENOENT') throw error;
    }
    await sleep(125);
  }
  throw new Error('Chrome DevTools endpoint did not become ready');
}

async function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const exceptions = [];
  let nextId = 0;
  socket.addEventListener('message', ({ data }) => {
    const result = JSON.parse(data);
    if (result.method === 'Runtime.exceptionThrown')
      exceptions.push(result.params.exceptionDetails.text);
    const command = pending.get(result.id);
    if (!command) return;
    pending.delete(result.id);
    if (result.error) command.reject(new Error(result.error.message));
    else command.resolve(result.result);
  });
  socket.addEventListener('close', () => {
    for (const command of pending.values())
      command.reject(new Error('Chrome DevTools connection closed'));
    pending.clear();
  });
  await Promise.race([
    once(socket, 'open'),
    once(socket, 'error').then(() => {
      throw new Error('DevTools socket failed');
    }),
  ]);
  return {
    exceptions,
    send(method, params) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => socket.close(),
  };
}

async function evaluate(client, expression) {
  const response = await client.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (response.exceptionDetails) {
    throw new Error(
      response.exceptionDetails.exception?.description ?? response.exceptionDetails.text
    );
  }
  return response.result.value;
}

async function ready(client) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate(client, 'typeof productionCheck === "function"')) return;
    await sleep(100);
  }
  throw new Error('The production example did not load');
}

async function verify(client) {
  const production = await evaluate(client, 'productionCheck()');
  const entered = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Worker never started held fetch')), 5000);
    heldRequest = (request) => {
      clearTimeout(timer);
      resolve(request);
    };
  });
  await evaluate(client, 'beginCancellation()');
  const request = await entered;
  const cancellation = await evaluate(client, 'finishCancellation()');
  if (!servedWorkers.size || client.exceptions.length)
    throw new Error('Missing Worker chunk or unhandled page exception');
  const ui = await evaluate(
    client,
    `new Promise((resolve, reject) => {
    const status = document.querySelector('#status');
    const deadline = setTimeout(() => { observer.disconnect(); reject(new Error('UI did not render a result')); }, 5000);
    const observer = new MutationObserver(() => {
      if (status.textContent !== '聚合完成') return;
      clearTimeout(deadline);
      observer.disconnect();
      const { stats, cells } = JSON.parse(document.querySelector('#summary').textContent);
      resolve({ status: status.textContent, stats, renderedCells: cells.length });
    });
    observer.observe(status, { childList: true });
    document.querySelector('form').requestSubmit();
  })`
  );
  if (ui.stats.acceptedCount !== 10_000 || ui.renderedCells !== 20)
    throw new Error('UI result was inconsistent');
  if (values.screenshot) {
    const screenshot = await client.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(values.screenshot, screenshot.data, 'base64');
  }
  console.log(
    JSON.stringify({
      production,
      cancellation: { request, ...cancellation },
      ui,
      workerChunks: [...servedWorkers],
      exceptions: client.exceptions,
    })
  );
}

async function benchmark(client) {
  const counts = values.size === undefined ? sizes : [Number(values.size)];
  const datasets = values.distribution === undefined ? distributions : [values.distribution];
  if (
    !counts.every((size) => sizes.includes(size)) ||
    !datasets.every((name) => distributions.includes(name))
  ) {
    throw new Error('Expected a supported fixture size and distribution');
  }
  const references = new Map();
  for (const size of counts) {
    for (const distribution of datasets) {
      const modes =
        distribution === 'uniform'
          ? ['sync', 'inline', 'packed-clone', 'packed-transfer', 'url']
          : ['sync', 'inline'];
      for (const mode of modes) {
        const repeat = size === 500_000 ? 10 : 5;
        const key = size + ':' + distribution;
        const expectedCellCount = references.get(key)?.cellCount;
        const parameters = { size, distribution, mode, repeat, expectedCellCount };
        // Prior cases can leave large JS objects waiting for GC on the shared tab.
        // Collect before each case, outside fixture construction and sample timing.
        await client.send('HeapProfiler.collectGarbage');
        const sample = await evaluate(
          client,
          `browserBenchmark(${JSON.stringify(parameters)})`
        ).catch((error) => {
          throw new Error('Browser benchmark failed for ' + JSON.stringify(parameters), {
            cause: error,
          });
        });
        if (mode === 'sync') references.set(key, sample);
        if (references.get(key).checksum !== sample.checksum)
          throw new Error('Worker checksum differs from sync: ' + key + ' ' + mode);
        console.log(JSON.stringify(sample));
      }
    }
  }
  if (client.exceptions.length) throw new Error('Uncaught exceptions during benchmark');
}

async function automate(origin) {
  const temp = resolve(tmpdir());
  const profile = await mkdtemp(join(temp, 'gis-spatial-chrome-'));
  const chrome =
    values.chrome ??
    process.env.CHROME_PATH ??
    (platform() === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'chromium');
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--no-first-run',
      '--disable-background-networking',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--remote-debugging-port=0',
      '--window-size=1280,900',
      '--disable-default-apps',
      `--user-data-dir=${profile}`,
      origin + '/preview/index.html?verify',
    ],
    { windowsHide: true, stdio: 'ignore' }
  );
  let client;
  try {
    client = await Promise.race([
      devToolsTarget(profile, child, origin).then(connect),
      once(child, 'error').then(([error]) => {
        throw error;
      }),
    ]);
    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await ready(client);
    const environment = {
      browser: await client.send('Browser.getVersion'),
      viewport: [1280, 900],
      mode: 'production dist, isolated headless foreground tab, no DevTools UI',
      benchmarkGc:
        'One CDP collection before each case; no forced collection between timed samples',
      os: platform(),
      release: release(),
      cpu: cpus()[0]?.model,
      cores: cpus().length,
      totalRamMiB: totalmem() / 2 ** 20,
      node: process.version,
      seed,
      grid,
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      url: origin + '/preview/index.html',
      idle: await evaluate(client, 'idleBaseline()'),
    };
    console.log(JSON.stringify({ environment }));
    if (values.benchmark) await benchmark(client);
    else await verify(client);
  } finally {
    client?.close();
    if (child.exitCode === null && child.pid) {
      child.kill();
      await Promise.race([once(child, 'exit'), sleep(1200)]);
    }
    if (dirname(profile) === temp && basename(profile).startsWith('gis-spatial-chrome-')) {
      await rm(profile, { recursive: true, force: true, maxRetries: 2 }).catch(() => {
        process.stderr.write('Temporary Chrome profile remains at ' + profile + '\n');
      });
    }
  }
}

await readFile(join(dist, 'index.html'));
const server = createServer((request, response) => {
  void serve(request, response).catch(() => response.writeHead(404).end('Not found'));
});
server.listen(values.serve ? Number(values.port) : 0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
if (values.serve) {
  console.log(origin + '/preview/index.html');
} else {
  try {
    await automate(origin);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
