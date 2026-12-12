import assert from 'node:assert/strict';
import process from 'node:process';
import { writeFile } from 'node:fs/promises';
import { awaitBrowser, serveGridDist, withChrome } from './chromium.mjs';

import {
  instrument,
  helpers,
  navigation,
  verifyCells,
  races,
  playback,
  slowFrame,
} from './temporal-checks.mjs';
import { Buffer } from 'node:buffer';

import { matrix } from './temporal-performance.mjs';
import { probeWebGL } from '../../sector-webgl/src/benchmark/probe.ts';
import { resources, recovery, edges, strip, cycles } from './temporal-resources.mjs';
const log = (value) => process.stdout.write(JSON.stringify(value) + '\n');
let payload = null;
let downloads = 0;
const server = await serveGridDist((url, request, response) => {
  if (url.pathname === '/preview/blank.html') {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Grid</title>');
    return true;
  }
  if (url.pathname === '/preview/series.json' && payload) {
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(payload);
    return true;
  }
  if (url.pathname.includes('denver-drive-test')) downloads++;
  if (url.pathname === '/preview/broken.json') {
    response.writeHead(200).end('{');
    return true;
  }
  return false;
});
async function run(client) {
  await client.send('Page.addScriptToEvaluateOnNewDocument', {
    source:
      'globalThis.probe=(' +
      probeWebGL +
      ')();(' +
      instrument +
      ')();(' +
      resources +
      ')();globalThis.strip=' +
      strip,
  });
  await client.send('Page.navigate', { url: server.origin + '/preview/temporal.html?test' });
  await awaitBrowser(client, 'window.temporal?.query');
  const evaluate = (code) =>
    client.evaluate(
      '(async()=>{const t=temporal;await t.ready;const $=id=>document.getElementById(id);' +
        code +
        '})()'
    );
  const initial = await evaluate(
    "return {stats:t.session()?.getStats(),message:$('status').textContent,frame:t.snapshot()?.result.stats,grid:t.grid.getDiagnostics(),ua:navigator.userAgent,viewport:[innerWidth,innerHeight],dpr:devicePixelRatio}"
  );
  log({ initial, downloads });
  assert.equal(initial.stats?.sourceCount, 5052);
  assert.ok(initial.grid.drawCalls > 0);
  if (process.env.TEMPORAL_SCREENSHOT) {
    const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.TEMPORAL_SCREENSHOT, Buffer.from(data, 'base64'));
  }
  if (process.argv.includes('--matrix')) {
    await matrix({
      log,
      evaluate,
      serve: (data) => {
        payload = data;
      },
    });
  } else await journeys(evaluate);
  assert.equal(downloads, 1);
  assert.deepEqual(client.exceptions, []);
}
try {
  await withChrome(server.origin + '/preview/blank.html', {}, run);
} finally {
  server.close();
}
async function journeys(evaluate) {
  for (const fn of [navigation, verifyCells, races, recovery, edges, playback, slowFrame, cycles]) {
    log({ [fn.name]: await evaluate('return (' + fn + ')((' + helpers + ')())') });
  }
}
