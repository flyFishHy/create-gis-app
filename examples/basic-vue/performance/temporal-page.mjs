/* global performance, requestAnimationFrame, setTimeout, devicePixelRatio, innerHeight, innerWidth */
import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core';
import { createOLAdapter, useOLMap } from '@gis-kit/adapter-ol';
import { toLonLat } from 'ol/proj.js';
import { coordinate, points, random } from './temporal-fixture.mjs';
import { observe, summary } from './temporal-metrics.mjs';
import { stats } from './temporal-index.mjs';
import 'ol/ol.css';

function check(value, label) {
  if (!value) throw new Error(label);
}
function config(discrete, locations, shared) {
  const spatial = {
    type: 'FeatureCollection',
    features: locations.map((coordinates, id) => ({
      type: 'Feature',
      id,
      properties: { id },
      geometry: { type: 'Point', coordinates },
    })),
  };
  const layer = {
    id: 'main',
    type: 'geojson',
    timeAxis: {
      source: { type: 'ref', key: 'rows' },
      timeField: 'ts',
      joinField: 'id',
      ...(discrete ? { fields: ['value'] } : { position: 'xy', fields: ['status'] }),
    },
    ...(discrete
      ? {
          source: { type: 'inline', data: spatial },
          legend: {
            type: 'category',
            field: 'value',
            items: [{ id: 'zero', label: 'zero', values: [0], color: '#008000' }],
          },
        }
      : {}),
  };
  return parseGISAppConfig({
    map: { projection: 'EPSG:3857', center: [0, 0], zoom: 6 },
    time: { loop: true },
    data: { rows: { type: 'url', url: discrete ? '/attributes.json' : '/tracks.json' } },
    layers: shared ? [layer, { ...layer, id: 'hidden', visible: false }] : [layer],
  });
}

function verify(source, locations, ms, discrete) {
  const step = ms / 1000;
  for (const [id, location] of locations.entries()) {
    const f = source.getFeatureById(id);
    const xy = toLonLat(f.getGeometry().getCoordinates());
    const expected = coordinate(location, discrete ? 0 : step);
    check(
      xy.every((v, j) => Math.abs(v - expected[j]) < 1e-8),
      'wrong coordinate at ' + ms
    );
    check(
      discrete
        ? f.get('value') === id + Math.floor(step)
        : f.get('status') === Math.floor(step / 5),
      'wrong attribute at ' + ms
    );
  }
}

function resources(app, rows) {
  return [
    app.time.clock.pending !== undefined,
    app.time.frames.bindings.size,
    app.time.listeners.size,
    app.layers.listeners.size,
    rows.participants.size,
    rows.retained,
  ];
}

async function stress(app, map, layer, locations, rows, probe) {
  const hidden = map
    .getLayers()
    .getArray()
    .find((l) => l.get('gisLayerId') === 'hidden')
    .getSource();
  const revisions = new Map(hidden.getFeatures().map((f) => [f, f.getRevision()]));
  const rand = random();
  const samples = [];
  const source = layer.getSource();
  for (let i = 0; i < 500; i++) {
    const ms = Math.floor((i % 2 ? rand() / 2 : 0.5 + rand() / 2) * 99000);
    const start = performance.now();
    app.time.seek(ms);
    samples.push(performance.now() - start);
    check(app.time.getState().currentTime === ms, 'seek time');
    if (i % 50 === 0 || i === 499) verify(source, locations, ms, false);
  }
  for (const [feature, revision] of revisions) {
    check(
      feature.getRevision() === revision && feature.get('status') === undefined,
      'hidden writes'
    );
  }
  check(stats.cursors === 2 && stats.compileMs.length === 1, 'index sharing');
  app.layers.setVisibility('hidden', true);
  verify(hidden, locations, app.time.getState().currentTime, false);
  await app.layers.remove('hidden');
  const baseline = resources(app, rows);
  const next = { ...app.config.layers[0], id: 'copy' };
  for (let i = 0; i < 20; i++) {
    const unsubscribe = app.time.subscribe(() => {});
    await app.layers.add(next);
    app.time.play();
    app.time.pause();
    unsubscribe();
    await app.layers.remove('copy');
    check(String(resources(app, rows)) === String(baseline), 'leak at cycle ' + i);
  }
  check(
    stats.compileMs.length === 1 && stats.cursors === 22,
    'unexpected compilation or cursor count'
  );
  check(probe.frames.length >= 500, 'missing samples');
  return { seekMs: summary(samples), cycles: 20, hiddenWrites: 0, baseline };
}

function boundaryChecks(app, probe, discrete) {
  if (discrete) {
    for (let n = 1; n <= 100; n++) app.time.seek(n);
    check(
      probe.frames.length === 100 &&
        probe.frames.every((f) => !f.explicitRedraws && !f.geometryWrites && !f.attributeWrites),
      'constant interval redraw'
    );
    app.time.seek(1000);
    const edge = probe.frames.at(-1);
    check(
      edge.attributeWrites === 10000 && edge.explicitRedraws === 1 && !edge.geometryWrites,
      'discrete boundary'
    );
  } else {
    app.time.seek(5000);
    const edge = probe.frames.at(-1);
    check(
      edge.geometryWrites === 1000 &&
        edge.attributeWrites === 1000 &&
        edge.changedFeatures === 1000,
      'mixed boundary'
    );
  }
  app.time.seek(0);
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function timed(app, probe, speed, warmup, seconds) {
  app.time.setSpeed(speed);
  probe.start();
  app.time.play();
  await delay(warmup * 1000);
  const start = performance.now();
  await delay(seconds * 1000);
  const end = performance.now();
  app.time.pause();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await delay(60);
  const result = probe.report(start, end);
  check(result.totalMs?.count > 0 && result.renderMs?.count > 0, 'missing time or render samples');
  return result;
}

globalThis.runTemporal = async function ({ kind, speed, warmup, seconds }) {
  const errors = [];
  const app = createGISApp({ onError: (error) => errors.push(error.message) }).use(
    createOLAdapter({ tools: false, zoomControl: false })
  );
  const discrete = kind === 'attributes';
  const locations = points(discrete ? 10000 : 1000);
  const setup = config(discrete, locations, kind === 'stress');
  const start = performance.now();
  await app.init(setup);
  const rows = app.data.get('rows');
  try {
    const initMs = performance.now() - start;
    app.map.setTarget('map');
    app.map.updateSize();
    const map = useOLMap(app);
    map.renderSync();
    const layer = map
      .getLayers()
      .getArray()
      .find((l) => l.get('gisLayerId') === 'main');
    const source = layer.getSource();
    const visible = source.getFeaturesInExtent(map.getView().calculateExtent()).length;
    check(visible === locations.length, 'viewport: ' + visible);
    const probe = observe(app, map, layer);
    check(stats.compileMs.length === 1, 'compile count');
    verify(source, locations, 0, discrete);
    let measurements;
    if (kind === 'stress') {
      measurements = await stress(app, map, layer, locations, rows, probe);
    } else {
      boundaryChecks(app, probe, discrete);
      measurements = await timed(app, probe, speed, warmup, seconds);
      check(measurements.explicitRedraws.max <= 1, 'too many redraws');
      if (discrete) check(!measurements.counts.geometryWrites, 'moved a station');
    }
    const end = discrete ? 49000 : 99000;
    app.time.seek(end);
    verify(source, locations, end, discrete);
    check(!errors.length, errors.join('; '));
    return {
      kind,
      speed,
      viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      entities: locations.length,
      visible,
      rows: rows.data.length,
      initMs,
      ...stats,
      ...measurements,
    };
  } finally {
    await app.dispose();
    check(String(resources(app, rows)) === 'false,0,0,0,0,0', 'dispose: ' + resources(app, rows));
  }
};
