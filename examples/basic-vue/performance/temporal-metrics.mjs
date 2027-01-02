/* global performance, PerformanceObserver, requestAnimationFrame, cancelAnimationFrame */
import Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';

export function summary(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => Number(sorted[Math.ceil(sorted.length * q) - 1].toFixed(3));
  return { count: values.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

// Instrument only this disposable page. Exclude native OL geometry notifications
// from explicit redraw counts and measure rendering separately from seeks.
export function observe(app, map, layer) {
  const port = app.layers.get('main').getInternalHandle().playback;
  const owners = new WeakMap();
  for (const f of layer.getSource().getFeatures()) owners.set(f.getGeometry(), f);
  const frames = [];
  let current;
  let inGeometry = false;
  const redraw = layer.changed;
  layer.changed = function () {
    if (current && !inGeometry) current.explicitRedraws++;
    return redraw.call(this);
  };
  const move = Point.prototype.setCoordinates;
  Point.prototype.setCoordinates = function (...args) {
    if (!current) return move.apply(this, args);
    current.geometryWrites++;
    current.changed.add(owners.get(this));
    inGeometry = true;
    try {
      return move.apply(this, args);
    } finally {
      inGeometry = false;
    }
  };
  for (const name of ['set', 'unset']) {
    const write = Feature.prototype[name];
    Feature.prototype[name] = function (...args) {
      if (current && args.at(-1) === true) {
        current.attributeWrites++;
        current.changed.add(this);
      }
      return write.apply(this, args);
    };
  }
  const prepare = port.prepareFrame;
  port.prepareFrame = function (...args) {
    const t = performance.now();
    const change = prepare.apply(this, args);
    const sampleMs = performance.now() - t;
    const apply = change.apply;
    change.apply = () => {
      const row = {
        t,
        sampleMs,
        changed: new Set(),
        geometryWrites: 0,
        attributeWrites: 0,
        explicitRedraws: 0,
      };
      current = row;
      const start = performance.now();
      try {
        apply.call(change);
      } finally {
        current = undefined;
      }
      const applyMs = performance.now() - start;
      row.changedFeatures = row.changed.size;
      delete row.changed;
      frames.push({ ...row, applyMs, totalMs: sampleMs + applyMs });
    };
    return change;
  };

  const renders = [];
  let start;
  map.on('precompose', () => {
    start = performance.now();
  });
  map.on('postrender', () => {
    if (start !== undefined) renders.push({ t: start, ms: performance.now() - start });
  });
  const tasks = [];
  const ticks = [];
  let pending;
  function tick(now) {
    ticks.push(now);
    pending = requestAnimationFrame(tick);
  }
  const observer = new PerformanceObserver((entries) => tasks.push(...entries.getEntries()));
  observer.observe({ type: 'longtask' });
  return {
    frames,
    start() {
      pending = requestAnimationFrame(tick);
    },
    report(from, to) {
      cancelAnimationFrame(pending);
      const samples = frames.filter((f) => f.t >= from && f.t < to);
      const draws = renders.filter((f) => f.t >= from && f.t < to);
      const stamps = ticks.filter((t) => t >= from && t < to);
      const intervals = stamps.slice(1).map((t, i) => t - stamps[i]);
      const fields = [
        'sampleMs',
        'applyMs',
        'totalMs',
        'geometryWrites',
        'attributeWrites',
        'changedFeatures',
        'explicitRedraws',
      ];
      const distributions = Object.fromEntries(
        fields.map((k) => [k, summary(samples.map((row) => row[k]))])
      );
      const counts = Object.fromEntries(
        fields.slice(3).map((k) => [k, samples.reduce((sum, row) => sum + row[k], 0)])
      );
      tasks.push(...observer.takeRecords());
      observer.disconnect();
      const longTasks = tasks.filter((e) => e.startTime >= from && e.startTime < to);
      return {
        ...distributions,
        counts,
        seconds: (to - from) / 1000,
        rafMs: summary(intervals),
        boundaryMs: summary(samples.filter((f) => f.attributeWrites).map((f) => f.totalMs)),
        missed60Hz: intervals.reduce((n, gap) => n + Math.max(0, Math.round(gap * 0.06) - 1), 0),
        renderMs: summary(draws.map((f) => f.ms)),
        longTasks: longTasks.length,
        longTaskMs: summary(longTasks.map((e) => e.duration)),
      };
    },
  };
}
