export function resources() {
  const root = globalThis;
  const signals = new Set();
  const timers = new Set();
  const prototype = root.AbortSignal.prototype;
  const add = prototype.addEventListener,
    remove = prototype.removeEventListener;
  prototype.addEventListener = function (type, fn, options) {
    if (type === 'abort') signals.add(fn);
    return add.call(this, type, fn, options);
  };
  prototype.removeEventListener = function (type, fn, options) {
    signals.delete(fn);
    return remove.call(this, type, fn, options);
  };
  const start = root.setTimeout,
    stop = root.clearTimeout;
  root.setTimeout = (fn, delay, ...args) => {
    const id = start(fn, delay, ...args);
    if ([120000, 30000].includes(delay)) timers.add(id);
    return id;
  };
  root.clearTimeout = (id) => {
    timers.delete(id);
    return stop(id);
  };
  root.tracked = () => ({ listeners: signals.size, deadlines: timers.size });
}

export async function recovery({ root, t, $, fixture, check, b, until }) {
  await t.load(fixture());
  const snapshot = t.snapshot(),
    label = $('committed').textContent,
    gl = root.testGL;
  const valid = () => t.snapshot() === snapshot && $('committed').textContent === label;
  root.beforeUpload = () => {
    const original = gl.getError;
    gl.getError = () => {
      gl.getError = original;
      return gl.OUT_OF_MEMORY;
    };
  };
  check(!(await t.query(b)) && valid(), 'upload rollback');
  const extension = gl.getExtension('WEBGL_lose_context');
  check(extension, 'context loss extension');
  const event = (type) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Missing ' + type)), 8000);
      gl.canvas.addEventListener(
        type,
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    });
  const lost = event('webglcontextlost');
  extension.loseContext();
  await lost;
  check(valid(), 'lost snapshot');
  const restored = event('webglcontextrestored');
  // Wait for the loss event dispatch to finish before requesting restoration.
  await new Promise((resolve) => root.requestAnimationFrame(resolve));
  extension.restoreContext();
  await restored;
  await until(() => {
    t.map.renderSync();
    return t.grid.getDiagnostics().drawCalls > 0;
  });
  check(valid(), 'restore label');
  check(await t.query(b), 'query after restore');
  return { label, draw: t.grid.getDiagnostics(), resources: root.probe.total() };
}

export async function edges({ root, t, check, b }) {
  const input = t.generate(129 * 128 + 1, 'uniform', 'unique');
  input.fields.measuredAt.values.fill(0);
  for (let row = 0; row < input.x.length; row++) {
    input.x[row] = (row % 129) * 100 + 50;
    input.y[row] = Math.floor(row / 129) * 100 + 50;
  }
  const last = input.x.length - 1;
  input.x[last] = 12750;
  input.y[last] = 2050;
  input.fields.measuredAt.values[last] = b.start;
  await t.load(input, true);
  await t.grid.setStyle({ strokeWidth: 4, strokeOpacity: 0.5, fillOpacity: 0 });
  const view = t.map.getView();
  view.setCenter([12800, 2050]);
  view.setResolution(1);
  const observations = [];
  for (const window of ['shared', 'exposed']) {
    if (window === 'exposed') await t.query(b);
    for (const dpr of [1, 2]) {
      t.map.setPixelRatio(dpr);
      for (const rotation of [0, Math.PI / 4, Math.PI / 2]) {
        view.setRotation(rotation);
        t.map.renderSync();
        const width = root.strip(root.testGL, dpr, rotation);
        check(
          Math.abs(width - 4) < 0.55,
          'edge ' + JSON.stringify({ window, dpr, rotation, width })
        );
        observations.push({
          window,
          dpr,
          rotation,
          width,
          draws: t.grid.getDiagnostics().drawCalls,
        });
      }
    }
  }
  return observations;
}
export function strip(gl, dpr, rotation) {
  const size = 48 * dpr;
  const bytes = new Uint8Array(size * size * 4);
  const left = Math.floor((gl.drawingBufferWidth - size) / 2),
    bottom = Math.floor((gl.drawingBufferHeight - size) / 2);
  gl.readPixels(left, bottom, size, size, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  let sum = 0;
  for (let i = 0; i < size * size; i++) {
    const x = (left + (i % size) + 0.5 - gl.drawingBufferWidth / 2) / dpr;
    const y = (bottom + Math.floor(i / size) + 0.5 - gl.drawingBufferHeight / 2) / dpr;
    const along = x * Math.sin(rotation) + y * Math.cos(rotation);
    if (along >= -12 && along < 12) sum += bytes[i * 4 + 3];
  }
  return sum / (255 * 0.5 * 24 * dpr * dpr);
}
export async function cycles({ root, t, fixture, b, check, frame }) {
  const rounds = [];
  for (let i = 0; i < 20; i++) {
    await t.load(fixture(), true);
    check(await t.query(b), 'cycle');
    const { created, terminated, active } = root.countsProbe;
    check(created - terminated === 1 && active === 0, 'worker count');
    rounds.push({ ...root.tracked(), ...root.countsProbe, ...root.probe.total() });
  }
  const pending = t.query(b);
  t.close();
  check(!(await pending), 'disposed while querying');
  await frame();
  const after = { ...root.tracked(), ...root.countsProbe, ...root.probe.total() };
  check(after.created === after.terminated && !after.active && !t.timer(), 'worker leak');
  check(!after.liveBuffers && !after.liveVaos, 'GPU leak');
  check(!after.deadlines && !after.listeners, 'cleanup ' + JSON.stringify(after));
  return { rounds, after };
}
