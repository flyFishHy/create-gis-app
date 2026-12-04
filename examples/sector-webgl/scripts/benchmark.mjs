import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout, clearTimeout } from 'node:timers';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { distributions, geoJson } from './dataset.mjs';

const { values } = parseArgs({
  options: {
    distribution: { type: 'string', default: 'uniform' },
    counts: { type: 'string', default: '200000,500000' },
    modes: { type: 'string', default: 'empty,culled,all,canvas' },
    scenes: { type: 'string', default: 'far,mid,near' },
    seconds: { type: 'string', default: '10' },
    repeat: { type: 'string', default: '3' },
    seed: { type: 'string', default: '1729' },
    width: { type: 'string', default: '1920' },
    height: { type: 'string', default: '1080' },
    dpr: { type: 'string', default: '1' },
    chrome: { type: 'string' },
    out: { type: 'string' },
    trace: { type: 'string' },
    swiftshader: { type: 'boolean' },
    object: { type: 'boolean' },
    'context-loss': { type: 'boolean' },
    precision: { type: 'boolean' },
  },
});

function list(key, allowed) {
  const items = [...new Set(values[key].split(','))];
  if (!items.every((item) => allowed.includes(item))) throw new Error(`Invalid --${key}.`);
  return items;
}

function number(value, key, min, max, integer = true) {
  const result = Number(value);
  if (
    !Number.isFinite(result) ||
    result < min ||
    result > max ||
    (integer && !Number.isInteger(result))
  ) {
    throw new RangeError(`Invalid --${key}.`);
  }
  return result;
}

const counts = [
  ...new Set(values.counts.split(',').map((count) => number(count, 'counts', 1, 500_000))),
];
const datasets = list('distribution', distributions);
const run = {
  modes: list('modes', ['empty', 'culled', 'all', 'canvas']),
  scenes: list('scenes', ['far', 'mid', 'near']),
  seconds: number(values.seconds, 'seconds', 0.1, 60, false),
  repeat: number(values.repeat, 'repeat', 1, 10),
  object: !!values.object,
  contextLoss: !!values['context-loss'],
};
const seed = number(values.seed, 'seed', 0, 0xffff_ffff);
const viewport = {
  width: number(values.width, 'width', 320, 4096),
  height: number(values.height, 'height', 240, 4096),
  deviceScaleFactor: number(values.dpr, 'dpr', 1, 3, false),
  mobile: false,
};
if (values.trace && !values.precision && counts.length * datasets.length !== 1) {
  throw new Error('--trace requires one count and one distribution.');
}

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
await access(join(dist, 'benchmark.html')).catch(() => {
  throw new Error('Build the sector-webgl example before running the benchmark.');
});
const temporaryRoot = resolve(tmpdir());
const temp = await mkdtemp(join(temporaryRoot, 'sector-benchmark-'));
const dataset = join(temp, 'dataset.geojson');
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.geojson': 'application/geo+json',
};
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = path === '/benchmark-data.geojson' ? dataset : resolve(dist, '.' + path);
    if (file !== dataset && !file.startsWith(resolve(dist) + sep))
      throw new Error('File is outside the example.');
    const { size } = await stat(file);
    response.writeHead(200, {
      'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
      'Content-Length': size,
      'Cache-Control': 'no-store',
    });
    await pipeline(createReadStream(file), response);
  } catch {
    if (!response.headersSent) response.writeHead(404);
    if (!response.destroyed) response.end();
  }
});

async function devTools(profile, child) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error(`Chromium exited with code ${child.exitCode}.`);
    try {
      const port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0];
      const pages = await (
        await globalThis.fetch(`http://127.0.0.1:${port}/json/list`, {
          signal: globalThis.AbortSignal.timeout(1000),
        })
      ).json();
      const page = pages.find((target) => target.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Chromium is still starting.
    }
    await sleep(100);
  }
  throw new Error('Chromium DevTools did not start.');
}

async function connect(url) {
  const socket = new globalThis.WebSocket(url);
  const pending = new Map();
  const events = new Map();
  let id = 0;
  await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(new Error('DevTools connection timed out.')), 5000);
    socket.onopen = () => {
      clearTimeout(timer);
      accept();
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error('DevTools connection failed.'));
    };
  });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
    events.get(message.method)?.(message.params);
  };
  return {
    close: () => socket.close(),
    send(method, params = {}, timeout = 10_000) {
      const request = ++id;
      return new Promise((accept, reject) => {
        const timer = setTimeout(() => {
          pending.delete(request);
          reject(new Error(`DevTools timeout for ${method}.`));
        }, timeout);
        pending.set(request, (message) => {
          clearTimeout(timer);
          pending.delete(request);
          if (message.error) reject(new Error(message.error.message));
          else accept(message.result);
        });
        socket.send(JSON.stringify({ id: request, method, params }));
      });
    },
    next(method) {
      return new Promise((accept, reject) => {
        const timer = setTimeout(() => {
          events.delete(method);
          reject(new Error(`DevTools event timeout for ${method}.`));
        }, 15_000);
        events.set(method, (params) => {
          clearTimeout(timer);
          events.delete(method);
          accept(params);
        });
      });
    },
  };
}

async function evaluate(client, expression, timeout) {
  const result = await client.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    timeout
  );
  if (result.exceptionDetails)
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

async function saveTrace(client, file) {
  const complete = client.next('Tracing.tracingComplete');
  await client.send('Tracing.end');
  const { stream } = await complete;
  async function* chunks() {
    try {
      for (;;) {
        const result = await client.send('IO.read', { handle: stream });
        yield result.base64Encoded ? Buffer.from(result.data, 'base64') : result.data;
        if (result.eof) break;
      }
    } finally {
      await client.send('IO.close', { handle: stream });
    }
  }
  await pipeline(Readable.from(chunks()), createWriteStream(file));
}

async function runInBrowser(client, expression, timeout) {
  const loaded = client.next('Page.loadEventFired');
  await client.send('Page.navigate', {
    url: `http://127.0.0.1:${server.address().port}/benchmark.html`,
  });
  await loaded;
  if (values.trace) {
    await client.send('Tracing.start', {
      categories: 'devtools.timeline,blink.user_timing,cc,gpu,toplevel',
      transferMode: 'ReturnAsStream',
    });
  }
  const result = await evaluate(client, expression, timeout);
  if (values.trace) await saveTrace(client, values.trace);
  return result;
}

let child;
let client;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const chrome =
    values.chrome ??
    process.env.CHROME_PATH ??
    (platform() === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'chromium');
  const profile = join(temp, 'chromium');
  child = spawn(
    chrome,
    [
      '--headless=new',
      '--no-first-run',
      '--disable-background-timer-throttling',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      ...(values.swiftshader
        ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
        : ['--enable-gpu']),
      'about:blank',
    ],
    { windowsHide: true, stdio: 'ignore' }
  );
  client = await Promise.race([
    devTools(profile, child).then(connect),
    once(child, 'error').then(([error]) => {
      throw error;
    }),
  ]);
  await client.send('Page.enable');
  await client.send('Emulation.setDeviceMetricsOverride', viewport);
  const browser = await client.send('Browser.getVersion');
  const host = { os: `${platform()} ${release()}`, cpu: cpus()[0]?.model, ramBytes: totalmem() };
  const report = {
    host,
    browser,
    viewport,
    seed,
    swiftshaderRequested: !!values.swiftshader,
    run,
    cases: [],
  };
  if (values.precision) {
    report.precision = await runInBrowser(client, 'runSectorPrecisionCheck()', 30_000);
    if (values.out) await writeFile(values.out, JSON.stringify(report, null, 2) + '\n');
  } else {
    for (const distribution of datasets) {
      for (const count of counts) {
        process.stderr.write(`Benchmarking ${distribution} / ${count}\n`);
        await pipeline(
          Readable.from(geoJson(count, distribution, seed)),
          createWriteStream(dataset)
        );
        const timeout =
          (run.seconds * run.repeat * run.modes.length * run.scenes.length + 240) * 1000;
        const result = await runInBrowser(
          client,
          `runSectorBenchmark(${JSON.stringify({ ...run, distribution })})`,
          timeout
        );
        report.cases.push({
          distribution,
          count,
          inputBytes: (await stat(dataset)).size,
          ...result,
        });
        if (values.out) await writeFile(values.out, JSON.stringify(report, null, 2) + '\n');
      }
    }
  }
  if (!values.out) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} finally {
  client?.close();
  if (child && child.exitCode === null) {
    child.kill();
    await Promise.race([once(child, 'exit'), sleep(1000)]);
  }
  server.closeAllConnections();
  server.close();
  if (dirname(temp) === temporaryRoot) {
    await rm(temp, { recursive: true, force: true, maxRetries: 2 }).catch(() => {
      process.stderr.write(`Temporary benchmark files: ${temp}\n`);
    });
  }
}
