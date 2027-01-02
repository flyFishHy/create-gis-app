/* global document, window */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { awaitBrowser, withChrome } from '../../grid-webgl/test/chromium.mjs';
import { frames } from './temporal-frames.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    chrome: { type: 'string' },
    screenshots: { type: 'string' },
    dpr: { type: 'string' },
  },
});
const page = positionals[0] ?? 'http://127.0.0.1:5173/temporal.html';
const dpr = Number(values.dpr ?? 1);
const folder = resolve(
  values.screenshots ??
    fileURLToPath(new URL('../../../.workflow/temporal-browser', import.meta.url))
);
await mkdir(folder, { recursive: true });

// Serialized into the page. A synchronous render also covers unchanged seeks.
// Inspect the actual canvas backing store, including its CSS-to-device scale.
async function renderedFrame(ms, oldCar, oldTrace) {
  const demo = window.temporal;
  const map = demo.map;
  if (ms !== null) demo.seek(ms);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('rendercomplete timed out at ' + ms)), 5000);
    map.once('rendercomplete', () => {
      clearTimeout(timeout);
      resolve();
    });
    map.renderSync();
  });
  function hits(pixel) {
    if (!pixel) return [];
    const ids = [];
    map.forEachFeatureAtPixel(pixel, (_feature, layer) => {
      if (layer) ids.push(layer.get('gisLayerId'));
    });
    return ids;
  }
  function read(id) {
    const layer = map
      .getLayers()
      .getArray()
      .find((item) => item.get('gisLayerId') === id);
    const [feature] = layer.getSource().getFeatures();
    const coordinate = feature.getGeometry()?.getCoordinates();
    const pixel = coordinate ? map.getPixelFromCoordinate(coordinate) : null;
    return {
      pixel,
      hits: hits(pixel),
      longitude: coordinate ? demo.toLonLat(coordinate)[0] : null,
      rsrp: feature.get('rsrp'),
      speed: feature.get('speed'),
      status: feature.get('status'),
    };
  }
  const site = read('sites');
  let color;
  const viewport = map.getViewport().getBoundingClientRect();
  for (const canvas of map.getViewport().querySelectorAll('canvas')) {
    const bounds = canvas.getBoundingClientRect();
    const x = Math.floor(
      ((viewport.left + site.pixel[0] - bounds.left) * canvas.width) / bounds.width
    );
    const y = Math.floor(
      ((viewport.top + site.pixel[1] - bounds.top) * canvas.height) / bounds.height
    );
    const rgba = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
    if (rgba[3])
      color = '#' + Array.from(rgba.slice(0, 3), (v) => v.toString(16).padStart(2, '0')).join('');
  }
  return {
    time: demo.read(),
    site,
    car: read('cars'),
    trace: read('trace-only'),
    color,
    oldCarHits: hits(oldCar),
    oldTraceHits: hits(oldTrace),
    maps: document.querySelectorAll('.ol-viewport').length,
  };
}

async function capture(client, name) {
  const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(folder, `${name}-dpr${dpr}.png`), data, 'base64');
}

async function waitFor(client, condition) {
  for (let i = 0; i < 100; i++) {
    if (await client.evaluate(condition)) return;
    await delay(40);
  }
  throw new Error('Timed out waiting for ' + condition);
}

async function click(client, pixel) {
  const [x, y] = pixel;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await client.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
}

function checkFrame(frame, [ms, rsrp, color, longitude, speed, status, traceX]) {
  assert.equal(frame.maps, 1);
  assert.equal(frame.time.playing, false);
  assert.equal(frame.time.currentTime, ms);
  assert.equal(frame.site.rsrp, rsrp);
  assert.equal(frame.color, color.toLowerCase());
  assert.deepEqual(frame.site.hits, ['sites']);
  assert.ok(Math.abs(frame.car.longitude - longitude) < 1e-8);
  assert.equal(frame.car.speed, speed);
  assert.equal(frame.car.status, status);
  assert.deepEqual(frame.car.hits, ['cars']);
  if (traceX === null) {
    assert.equal(frame.trace.longitude, null);
    assert.equal(frame.trace.pixel, null);
    assert.deepEqual(frame.oldTraceHits, []);
  } else {
    assert.ok(Math.abs(frame.trace.longitude - traceX) < 1e-8);
    assert.deepEqual(frame.trace.hits, ['trace-only']);
  }
}

async function exercise(client) {
  const read = (ms = null, previous) =>
    client.evaluate(
      '(' +
        renderedFrame.toString() +
        ')(...' +
        JSON.stringify([ms, previous?.car.pixel, previous?.trace.pixel]) +
        ')'
    );
  const initial = await read();
  checkFrame(initial, frames[0]);
  await capture(client, 'initial');
  await click(client, initial.car.pixel);
  await waitFor(client, 'temporal.selection()?.id==="car-1"');
  let previous = initial;
  for (const expected of frames) {
    const [ms] = expected;
    const frame = await read(ms, previous);
    checkFrame(frame, expected);
    if (previous.time.currentTime !== ms) assert.deepEqual(frame.oldCarHits, []);
    if (ms === 5000) {
      await capture(client, 'middle');
      await click(client, initial.car.pixel);
      await waitFor(client, '!temporal.selection()');
      await click(client, frame.car.pixel);
      await waitFor(client, 'temporal.selection()?.properties.speed===20');
    }
    if (ms === 10000) await capture(client, 'end');
    if (ms === 0 && previous.time.currentTime === 10000) await capture(client, 'rewind');
    previous = frame;
    console.log(
      ms,
      frame.color,
      frame.car.longitude.toFixed(6),
      frame.car.speed,
      frame.car.status,
      frame.trace.longitude
    );
  }
  await client.evaluate('temporal.setSpeed(2);temporal.play()');
  await waitFor(client, 'temporal.read().currentTime>100');
  await client.evaluate('temporal.pause()');
  const paused = await read();
  await delay(150);
  assert.equal(paused.time.playing, false);
  assert.equal(paused.time.speed, 2);
  assert.deepEqual((await read()).time, paused.time);
  await client.evaluate('temporal.setLoop(true);temporal.seek(9999);temporal.play()');
  await waitFor(client, 'temporal.read().playing && temporal.read().currentTime<4000');
  await client.evaluate('temporal.stop()');
  checkFrame(await read(), frames[0]);
  await client.evaluate('temporal.play(); temporal.destroy()');
  assert.equal(await client.evaluate('temporal.read().playing'), false);
  assert.equal(await client.evaluate('document.querySelectorAll(".ol-viewport").length'), 0);
  await client.evaluate('temporal.rebuild()');
  checkFrame(await read(), frames[0]);
  checkFrame(await read(4000), frames[2]);
  await client.evaluate('temporal.destroy()');
  assert.deepEqual(client.exceptions, []);
}

await withChrome(page, values, async (client) => {
  try {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: dpr,
      mobile: false,
    });
    await awaitBrowser(client, 'window.temporal?.read');
    await exercise(client);
    console.log('Temporal browser checks passed', dpr, folder);
  } catch (error) {
    await capture(client, 'failure').catch(() => {});
    console.error(client.exceptions);
    throw error;
  }
});
