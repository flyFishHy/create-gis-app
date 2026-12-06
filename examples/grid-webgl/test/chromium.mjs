import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { platform, tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

export async function serveGridDist(route = () => false, port = 0) {
  const server = createServer((request, response) => {
    void serve(request, response, route).catch(() => {
      if (!response.headersSent) response.writeHead(404);
      response.end();
    });
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

async function serve(request, response, route) {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (await route(url, request, response)) return;
  const name = url.pathname.replace(/^\/preview\//, '').replace(/^\/+/, '');
  const path = resolve(dist, name);
  if (!path.startsWith(resolve(dist) + sep)) throw new Error('Invalid production path');
  const body = await readFile(path);
  response
    .writeHead(200, { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream' })
    .end(body);
}

async function target(profile, child, origin) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (child.exitCode !== null) throw new Error('Chrome exited before starting DevTools');
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
      const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      const page = pages.find((item) => item.type === 'page' && item.url.startsWith(origin));
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch (error) {
      if (error.code && error.code !== 'ENOENT') throw error;
    }
    await delay(125);
  }
  throw new Error('Chrome DevTools did not become ready');
}

async function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const exceptions = [];
  let id = 0;
  socket.addEventListener('message', ({ data }) => {
    const packet = JSON.parse(data);
    if (packet.method === 'Runtime.exceptionThrown') {
      const { exception, text } = packet.params.exceptionDetails;
      exceptions.push(exception?.description ?? text);
    }
    const waiter = pending.get(packet.id);
    if (!waiter) return;
    pending.delete(packet.id);
    if (packet.error) waiter.reject(new Error(packet.error.message));
    else waiter.resolve(packet.result);
  });
  socket.addEventListener('close', () => {
    for (const waiter of pending.values()) waiter.reject(new Error('Chrome DevTools disconnected'));
    pending.clear();
  });
  await Promise.race([
    once(socket, 'open'),
    once(socket, 'error').then(() => {
      throw new Error('DevTools socket failed');
    }),
  ]);
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      id++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return {
    send,
    exceptions,
    close: () => socket.close(),
    async evaluate(expression) {
      const payload = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (payload.exceptionDetails)
        throw new Error(
          payload.exceptionDetails.exception?.description ?? payload.exceptionDetails.text
        );
      return payload.result.value;
    },
  };
}

export async function awaitBrowser(client, symbol) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await client.evaluate('typeof ' + symbol + ' === "function"')) return;
    await delay(100);
  }
  throw new Error('Production page did not initialize ' + symbol);
}

export async function withChrome(url, options, use) {
  const temp = resolve(tmpdir());
  const profile = await mkdtemp(join(temp, 'gis-grid-chrome-'));
  const chrome =
    options.chrome ??
    process.env.CHROME_PATH ??
    (platform() === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'chromium');
  const child = spawn(
    chrome,
    [
      '--headless=new',
      '--enable-gpu',
      '--no-first-run',
      '--disable-background-networking',
      '--disable-background-timer-throttling',
      '--remote-debugging-port=0',
      '--window-size=1280,940',
      '--user-data-dir=' + profile,
      url,
    ],
    { windowsHide: true, stdio: 'ignore' }
  );
  let client;
  try {
    client = await Promise.race([
      target(profile, child, new URL(url).origin).then(connect),
      once(child, 'error').then(([error]) => {
        throw error;
      }),
    ]);
    await client.send('Runtime.enable');
    await client.send('Page.enable');
    return await use(client);
  } finally {
    client?.close();
    if (child.exitCode === null && child.pid) {
      child.kill();
      await Promise.race([once(child, 'exit'), delay(1500)]);
    }
    if (dirname(profile) === temp && basename(profile).startsWith('gis-grid-chrome-')) {
      await rm(profile, { recursive: true, force: true, maxRetries: 2 }).catch(() =>
        process.stderr.write('Temporary Chrome profile remains at ' + profile + '\n')
      );
    }
  }
}
