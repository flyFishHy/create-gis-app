// These functions run in the production page through the existing Chromium runner.
export function instrument() {
  const root = globalThis;
  const counters = { created: 0, terminated: 0, queries: 0, opens: 0, active: 0, peak: 0 };
  root.countsProbe = counters;
  root.Worker = class extends root.Worker {
    constructor(...args) {
      super(...args);
      this.pending = 0;
      counters.created++;
      this.addEventListener('message', () => {
        this.pending--;
        counters.active--;
      });
    }
    postMessage(message, ...args) {
      if (message.type === 'query') counters.queries++;
      if (message.type === 'open') counters.opens++;
      this.pending++;
      counters.active++;
      counters.peak = Math.max(counters.peak, counters.active);
      return super.postMessage(message, ...args);
    }
    terminate() {
      counters.active -= this.pending;
      counters.terminated++;
      super.terminate();
    }
  };
  const prototype = root.WebGL2RenderingContext.prototype;
  const upload = prototype.bufferData;
  prototype.bufferData = function (...args) {
    root.testGL = this;
    const hook = root.beforeUpload;
    root.beforeUpload = undefined;
    hook?.();
    return upload.apply(this, args);
  };
}

export function helpers() {
  const root = globalThis;
  const t = root.temporal;
  const $ = (id) => root.document.getElementById(id);
  function check(value, message) {
    if (!value) throw Error(message + ' / ' + $('status').textContent);
  }
  const frame = () => new Promise((resolve) => root.requestAnimationFrame(resolve));
  async function until(condition) {
    const start = performance.now();
    while (!condition()) {
      if (performance.now() - start > 10000)
        throw Error('Timeout ' + condition + ' ' + $('status').textContent);
      await frame();
    }
  }
  const idle = () => until(() => $('cancel').disabled);
  function sample(x) {
    const pixel = t.map.getPixelFromCoordinate([x, 50]);
    return t.inspect(pixel);
  }
  function color(x) {
    t.map.renderSync();
    const gl = root.testGL;
    const [u, v] = t.map.getPixelFromCoordinate([x, 50]);
    const rgba = new Uint8Array(4);
    gl.readPixels(
      Math.floor(u),
      gl.drawingBufferHeight - 1 - Math.floor(v),
      1,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      rgba
    );
    return [...rgba];
  }
  const a = { start: 0, endExclusive: 3600000 };
  const b = { start: 3600000, endExclusive: 7200000 };
  function fixture() {
    const input = t.generate(4, 'uniform', 'unique');
    input.x.set([250, 50, 150, 150]);
    input.y.fill(50);
    input.fields.measuredAt.values.set([b.start, 0, b.start, 0]);
    input.fields.rsrpDbm.values.set([-80, -120, -120, -80]);
    return input;
  }
  return { root, t, $, check, frame, until, idle, sample, color, a, b, fixture };
}

export async function navigation({ t, root, $, idle, check, until }) {
  const initial = t.snapshot();
  const old = t.map.getView().getResolution();
  $('next').click();
  await idle();
  check(t.snapshot() !== initial && t.map.getView().getResolution() === old, 'next changed view');
  $('prev').click();
  await idle();
  check(t.snapshot().range.start === initial.range.start, 'previous');
  $('play').click();
  await idle();
  check(t.timer() !== undefined, 'missing playback timer');
  $('play').click();
  check(!t.playing() && t.timer() === undefined, 'pause failed');
  const start = root.countsProbe.queries;
  for (let i = 0; i < 100; i++) {
    $('seek').value = String(i % 6);
    $('seek').dispatchEvent(new root.Event('input'));
  }
  await idle();
  check(root.countsProbe.queries - start === 2, 'unbounded query backlog');
  check(t.snapshot().range.start === initial.range.start + 3 * 3600000, 'stale window');
  check($('committed').textContent === $('desired').textContent, 'stale label');
  $('seek').value = '4';
  $('seek').dispatchEvent(new root.Event('input'));
  await idle();
  $('play').click();
  await until(() => !t.playing());
  check(
    t.snapshot().range.endExclusive === t.session().getStats().timeExtent.endExclusive,
    'last window'
  );
  for (let i = 0; i < 20; i++) await t.session().query(initial.range);
  check(
    root.countsProbe.created === 1 && root.countsProbe.opens === 1 && root.countsProbe.peak === 1,
    'source reopened'
  );
  return { ...root.countsProbe };
}

export async function verifyCells({ t, $, check, a, b, fixture, sample, color, idle }) {
  const input = fixture();
  await t.load(input, true);
  check(input.x.byteLength === 0, 'packed transfer');
  t.map.renderSync();
  t.map.getView().setResolution(0.5);
  t.map.renderSync();
  const red = color(50),
    green = color(150);
  check(red[0] === 220 && green[1] === 197, 'colors ' + red + ' ' + green);
  check(sample(150).rows[0] === 3, 'source A');
  const first = t.snapshot();
  const before = $('legend').textContent;
  await t.query(b);
  check($('cell').textContent.includes('单击'), 'old selection');
  check(color(50)[3] === 0 && color(150)[0] === 220, 'stale pixels');
  check(!sample(50) && sample(150).rows[0] === 2, 'source B');
  check(sample(250).rows[0] === 0, 'new cell');
  check(before === $('legend').textContent, 'unstable legend');
  $('legend').firstElementChild.click();
  t.map.renderSync();
  check(!sample(250) && sample(150)?.hit.cell.pointCount === 1, 'filter');
  $('legend').firstElementChild.click();
  await t.query({ start: -1, endExclusive: 0 });
  const empty = t.snapshot();
  check(
    !sample(150) && color(150)[3] === 0 && t.grid.getDiagnostics().geometryBytes === 0,
    'empty drawing'
  );
  check(
    empty.result.membership.offsets.length === 1 && !empty.sourceRowIndices.length,
    'empty CSR'
  );
  await t.query(a);
  check(t.snapshot().result.stats.cellCount === first.result.stats.cellCount, 'recovery');
  $('metric').value = 'meanSinr';
  $('metric').dispatchEvent(new globalThis.Event('change'));
  await idle();
  check($('legend').textContent.includes('-10'), 'metric legend');
  return { red, green, empty: empty.result.stats };
}

export async function races({ root, t, a, b, fixture, check, $ }) {
  let next;
  root.beforeUpload = () => {
    next = t.query(b);
  };
  check(!(await t.query(a)), 'staging abort');
  check((await next) && t.snapshot().range.start === b.start, 'staging latest');
  const previous = t.grid.getDiagnostics().load;
  const changed = () => {
    if (previous === t.grid.getDiagnostics().load) return;
    t.grid.un('change', changed);
    check(t.snapshot().range.start === a.start, 'commit boundary label');
    next = t.query(b);
  };
  t.grid.on('change', changed);
  await t.query(a);
  check((await next) && t.snapshot().range.start === b.start, 'commit reentry');
  const before = t.snapshot();
  check(
    !(await t.query({ start: 1, endExclusive: 1 })) && t.snapshot() === before,
    'error rollback'
  );
  const earlier = t.load(fixture());
  const clone = fixture();
  await t.load(clone);
  await earlier;
  check(clone.x.length === 4 && t.snapshot().range.start === a.start, 'session replacement');
  await t.load(t.generate(8, 'missing', 'unique'));
  check($('navigation').disabled && !t.snapshot().sourceRowIndices.length, 'no valid timestamps');
  await t.load({
    kind: 'xy',
    crs: 'EPSG:3857',
    points: [{ x: 0, y: 0, properties: { measuredAt: 0 } }],
  });
  check(t.snapshot().result.stats.inputCount === 1, 'inline');
  for (const url of [
    './missing.json',
    './broken.json',
    root.location.origin.replace('127.0.0.1', 'localhost') + '/preview/broken.json',
  ]) {
    await t.load({ kind: 'geojson-url', url });
    check(
      $('status').textContent.includes('未切换') && t.snapshot().result.stats.inputCount === 1,
      'URL error'
    );
  }
  return { status: $('status').textContent, counts: { ...root.countsProbe } };
}
export async function playback({ root, t, check, $, until, idle }) {
  await t.load(t.generate(10000, 'uniform', 'clustered'), true);
  const before = root.countsProbe.queries;
  const windows = [];
  $('play').click();
  for (let i = 1; i <= 20; i++) {
    await until(() => root.countsProbe.queries >= before + i);
    await idle();
    windows.push(t.snapshot().range.start);
  }
  $('play').click();
  check(!t.playing() && !t.timer(), 'pending playback');
  check(
    windows.every((v, i) => v === windows[0] + i * 3600000),
    'playback skipped windows'
  );
  return { windows, counts: { ...root.countsProbe } };
}
export async function slowFrame({ root, t, $, check, until, idle }) {
  await t.load(t.generate(10000, 'uniform', 'clustered'), true);
  const current = t.session();
  const query = current.query.bind(current);
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let calls = 0;
  current.query = async (...args) => {
    calls++;
    const result = await query(...args);
    await held;
    return result;
  };
  $('play').click();
  await until(() => calls === 1);
  const start = performance.now();
  await until(() => performance.now() - start > 1100);
  check(calls === 1 && t.timer() === undefined, 'slow playback queued another frame');
  release();
  await idle();
  check(t.timer() !== undefined, 'play did not schedule next frame');
  const doc = root.document;
  Object.defineProperty(doc, 'hidden', { configurable: true, value: true });
  try {
    doc.dispatchEvent(new root.Event('visibilitychange'));
  } finally {
    delete doc.hidden;
  }
  doc.dispatchEvent(new root.Event('visibilitychange'));
  check(!t.timer() && !t.playing() && calls === 1, 'hidden playback resumed unexpectedly');
  return { calls, playing: t.playing(), heldMs: performance.now() - start };
}
