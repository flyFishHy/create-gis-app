import { createGISApp } from '@gis-kit/gis-core';
import { createOLAdapter, useOLMap } from '@gis-kit/adapter-ol';
import { AppStateImpl } from '../../../packages/core/src/state/app-state.ts';
import {
  createFakeLayerDefinition,
  createFakeMapPlugin,
} from '../../../packages/core/test/fake-map.ts';
import { frame, longs, measureCounters, stopCounters, summary, track, wait } from './metrics.mjs';

function legends(count) {
  return Array.from({ length: count }, (_, scheme) => ({
    type: 'category',
    id: 'scheme-' + scheme,
    field: 'value',
    items: Array.from({ length: count === 1 ? 5 : 10 }, (_, value) => ({
      id: 'item-' + value,
      label: 'Value ' + value,
      values: [value],
      color: '#2563eb',
    })),
  }));
}
function layers(count, schemes, isOL = false) {
  return Array.from({ length: count }, (_, index) => ({
    id: 'layer-' + index,
    type: isOL ? 'geojson' : 'probe',
    ...(isOL
      ? { source: { type: 'inline', data: { type: 'FeatureCollection', features: [] } } }
      : {}),
    ...(schemes ? { legends: legends(schemes), activeLegendId: 'scheme-0' } : {}),
  }));
}
function instrument(app) {
  for (const [service, method, key] of [
    [app.map, 'snapshot', 'map'],
    [app.layers, 'list', 'layers'],
    [app.data, 'snapshot', 'data'],
  ]) {
    const original = service[method].bind(service);
    service[method] = () => track(key, original);
  }
}
const refresh = AppStateImpl.prototype.refresh;
AppStateImpl.prototype.refresh = function timedRefresh(...args) {
  return track('refresh', () => refresh.apply(this, args));
};

async function isolated(count, schemes) {
  const app = createGISApp().use(
    createFakeMapPlugin(undefined, { probe: createFakeLayerDefinition() })
  );
  const children = layers(count, schemes);
  const selected = count === 100 && schemes === 1;
  const config = selected ? [{ id: 'group', type: 'GROUP', children }] : children;
  const samples = [];
  let notifications = 0;
  try {
    await app.init({ map: { center: [0, 0], zoom: 2 }, layers: config });
    instrument(app);
    app.context.state.subscribe(() => notifications++);
    const view = app.map.getView();
    const actions = [
      [
        'map',
        600,
        (index) => {
          if (index % 2 === 0) view.setCenter([index, index + 1]);
          else view.setZoom(2 + (index % 101) / 100);
        },
      ],
      ...(selected
        ? [
            ['layer', 100, (index) => app.layers.setVisibility('layer-0', index % 2 === 1)],
            ['batch', 1, (index) => app.layers.setVisibility('group', index % 2 === 1)],
            ['unchanged', 100, () => view.setCenter(view.getCenter())],
          ]
        : []),
    ];
    for (const [scenario, steps, action] of actions) {
      for (let trial = -3; trial < 10; trial++) {
        const previous = app.context.state.snapshot();
        const notified = notifications;
        const measured = measureCounters();
        let elapsed = 0;
        for (let offset = 0; offset < steps; offset += 25) {
          const started = performance.now();
          for (let step = offset; step < Math.min(offset + 25, steps); step++) {
            action(step + (scenario === 'batch' ? trial + 3 : 0));
          }
          elapsed += performance.now() - started;
          if (offset + 25 < steps) await wait(0);
        }
        stopCounters();
        const next = app.context.state.snapshot();
        if (trial >= 0)
          samples.push({
            count,
            schemes,
            trial,
            scenario,
            elapsed,
            revision: next.revision - previous.revision,
            notifications: notifications - notified,
            stableLayers: next.layers === previous.layers,
            stableData: next.data === previous.data,
            metrics: measured,
          });
        await frame();
      }
    }
  } finally {
    stopCounters();
    await app.dispose();
  }
  return samples;
}

export async function snapshot(reportProgress, saveCase = () => {}) {
  const samples = [];
  for (const count of [10, 100, 500]) {
    for (const schemes of [0, 1, 3]) {
      reportProgress(`${count} layers / ${schemes} legend schemes`);
      const current = await isolated(count, schemes);
      await saveCase(current);
      samples.push(...current);
    }
  }
  return samples;
}

const viewMatrix = [10, 100, 500].flatMap((n) => [
  [n, 0],
  [n, 1],
]);

export async function realView(target, reportProgress, pointer = false, matrix = viewMatrix) {
  const samples = [];
  target.hidden = false;
  try {
    for (const [count, schemes] of matrix) {
      const app = createGISApp().use(createOLAdapter({ tools: false }));
      let notifications = 0;
      try {
        await app.init({
          map: { center: [0, 0], zoom: 4 },
          layers: layers(count, schemes, true),
        });
        useOLMap(app).setTarget(target);
        instrument(app);
        app.context.state.subscribe(() => notifications++);
        for (let index = 0; index < 3; index++) await frame();
        const view = useOLMap(app).getView();
        const initialCenter = view.getCenter()?.slice();
        const initialZoom = view.getZoom();
        const scenario = `${count} layers / ${schemes} schemes`;
        reportProgress(pointer ? `Drag and zoom now. ${scenario}` : scenario);
        const frames = [];
        const metrics = measureCounters();
        const start = await frame();
        let previous = start;
        let current = start;
        let lastZoomBand = -1;
        while (current - start < 10000) {
          if (!pointer) {
            view.setCenter([2 * (current - start), current - start]);
            const zoomBand = Math.floor((current - start) / 1000);
            if (zoomBand !== lastZoomBand) {
              view.setZoom(4 + (zoomBand % 3) / 3);
              lastZoomBand = zoomBand;
            }
          }
          const next = await frame();
          frames.push(next - previous);
          previous = next;
          current = next;
        }
        stopCounters();
        samples.push({
          count,
          schemes,
          frames,
          summary: summary(frames),
          notifications,
          metrics,
          initialCenter,
          initialZoom,
          finalCenter: view.getCenter(),
          finalZoom: view.getZoom(),
          longTasks: longs(start, current),
        });
      } finally {
        stopCounters();
        await app.dispose();
      }
    }
  } finally {
    target.hidden = true;
  }
  return samples;
}
/* global performance */
