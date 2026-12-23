import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import type { GridAggregateOptions } from '@gis-kit/spatial-analysis';
import { GridWebGLLayer } from '@gis-kit/ol-extensions';
import { probeWebGL } from '../../sector-webgl/src/benchmark/probe.js';
import { ensure, rejected, verifyStrokeTransactions } from './stroke-transactions.js';

const crs = 'EPSG:3857';
const options: GridAggregateOptions = {
  grid: { crs, cellSize: 100 },
  membership: 'indices',
  metrics: [{ id: 'total', field: 'val', operation: 'sum' }],
};
const json = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { val: 3 } },
  ],
};
const xy = { kind: 'xy', crs, points: [{ x: 10, y: 10, properties: { val: 3 } }] } as const;

function readSnapshot(layer: GridWebGLLayer) {
  return JSON.stringify({
    stats: layer.getDataStats(),
    bounds: layer.getGridBounds(),
    fields: layer.getFieldObservations('total'),
    members: Array.from(layer.getCellMembers({ ix: 0, iy: 0 }) ?? []),
  });
}

function makeMap(layer: GridWebGLLayer) {
  const target = document.createElement('div');
  Object.assign(target.style, { width: '300px', height: '300px' });
  document.body.append(target);
  const view = new View({ center: [0, 0], resolution: 1, projection: crs });
  const map = new Map({ target, view, layers: [layer], controls: [], interactions: [] });
  map.setSize([300, 300]);
  return { target, view, map };
}

async function verifyPickRestore(
  layer: GridWebGLLayer,
  map: Map,
  target: HTMLElement,
  rotated: number[]
) {
  const canvas = target.querySelector<HTMLCanvasElement>('canvas.ol-layer');
  const loss = canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context');
  let restored = false;
  if (loss && canvas) {
    const received = new Promise<void>((resolve) =>
      canvas.addEventListener('webglcontextlost', () => resolve(), { once: true })
    );
    loss.loseContext();
    await received;
    ensure(layer.pick(map, rotated).hits.length === 0, 'Lost context stayed pickable');
    await new Promise((resolve) => setTimeout(resolve, 120));
    const recovered = new Promise<void>((resolve) =>
      canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true })
    );
    loss.restoreContext();
    await recovered;
    for (let attempt = 0; attempt < 60 && !restored; attempt++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      map.renderSync();
      restored = layer.pick(map, rotated).hits.length === 1;
    }
    ensure(restored, 'Current grid was not restored');
  }

  return restored;
}

async function exerciseMap(layer: GridWebGLLayer) {
  const { target, map, view } = makeMap(layer);
  try {
    map.renderSync();
    const px = map.getPixelFromCoordinate([50, 50]);
    ensure(layer.pick(map, px).hits[0]?.cell.id === '0:0', 'Rendered cell was not picked');
    view.setRotation(Math.PI / 4);
    ensure(layer.pick(map, px).hits.length === 0, 'Stale frame was used after map rotation');
    map.renderSync();
    const rotated = map.getPixelFromCoordinate([50, 50]);
    ensure(
      layer.pick(map, rotated).hits[0]?.featureKey.endsWith('/0:0'),
      'Rotated click missed grid'
    );
    layer.setHighlight({ ix: 0, iy: 0 });
    map.renderSync();
    await layer.setStyle({
      legend: {
        type: 'category',
        field: 'total',
        items: [{ id: 'selected', values: [1], color: '#0f0' }],
      },
    });
    layer.setLegendFilter('selected');
    map.renderSync();
    ensure(layer.pick(map, rotated).hits.length === 0, 'Filtered cell remained pickable');
    layer.setLegendFilter(undefined);
    map.renderSync();
    ensure(layer.pick(map, rotated).hits.length === 1, 'Filter clear did not restore the cell');
    layer.setOpacity(0);
    ensure(layer.pick(map, rotated).hits.length === 0, 'Hidden layer stayed pickable');
    layer.setOpacity(1);
    map.renderSync();
    const restored = await verifyPickRestore(layer, map, target, rotated);
    return { pick: 'rotation, filter and opacity', restored };
  } finally {
    map.setTarget(undefined);
    map.dispose();
    target.remove();
  }
}

async function verifyGridLayer() {
  const layer = new GridWebGLLayer();
  const packed = {
    kind: 'packed-xy',
    crs,
    x: Float64Array.of(10),
    y: Float64Array.of(10),
    fields: { val: { values: Float64Array.of(3) } },
  } as const;
  try {
    await layer.setResult(aggregateGrid(xy, options));
    const expected = readSnapshot(layer);
    await layer.setData({ kind: 'geojson-url', url: './grid-fixture.geojson' }, options);
    ensure(readSnapshot(layer) === expected, 'URL GridResult differs from SDK');
    await layer.setData({ kind: 'geojson', data: json }, options);
    ensure(readSnapshot(layer) === expected, 'Inline GridResult differs from SDK');
    await layer.setData(packed, options);
    ensure(
      packed.x.byteLength === 8 && readSnapshot(layer) === expected,
      'Packed clone changed ownership or result'
    );
    await layer.setData(packed, options, { transferInput: true });
    ensure(
      Object.is(packed.x.byteLength, 0) && readSnapshot(layer) === expected,
      'Packed transfer did not detach or match'
    );
    await rejected(
      layer.setData({ kind: 'geojson-url', url: './missing.geojson' }, options),
      'FETCH_FAILED'
    );
    ensure(readSnapshot(layer) === expected, 'Worker failure lost the previous result');
    const map = await exerciseMap(layer);
    const lifecycle = await verifyCommittedIdentity(layer);
    return {
      modes: ['result', 'url', 'inline', 'packed-clone', 'packed-transfer'],
      map,
      lifecycle,
      strokePick: await verifyStrokePick(),
    };
  } finally {
    layer.dispose();
  }
}

function checkFilteredPick(layer: GridWebGLLayer, map: Map) {
  const click = (xx: number) => layer.pick(map, map.getPixelFromCoordinate([xx, 50])).hits;
  ensure(click(99.25)[0]?.cell.id === '0:0', 'Nominal shared half-width did not pick');
  ensure(click(98.5).length === 0, 'Shared stroke still picked at the full width');
  ensure(click(100)[0]?.cell.id === '1:0', 'Shared boundary violated half-open cell ownership');
  layer.setLegendFilter('left');
  ensure(click(99.25).length === 0, 'A stale frame was used after filtering');
  map.renderSync();
  ensure(!click(98.5).length, 'Filtered edge moved into the left cell');
  ensure(click(100.75)[0]?.cell.id === '0:0', 'Exterior band missed the visible owner');
}
function checkOuterSelection(layer: GridWebGLLayer, map: Map) {
  layer.setExtent([100.25, 20, 120, 80]);
  map.renderSync();
  const hit = layer.pick(map, map.getPixelFromCoordinate([100.75, 50])).hits[0];
  ensure(
    hit?.cell.id === '0:0' && layer.canSelectCell(hit.cell, hit.featureKey),
    'Clipped exterior not selectable'
  );
  ensure(!layer.canSelectCell(hit.cell, hit.featureKey + '-old'), 'Stale selection key accepted');
  ensure(
    !layer.pick(map, map.getPixelFromCoordinate([100, 50])).hits.length,
    'Picked outside clip'
  );
  layer.setExtent(undefined);
  map.renderSync();
}

async function verifyStrokePick() {
  const probe = probeWebGL();
  const legend = {
    type: 'category',
    field: 'total',
    items: [
      { id: 'left', values: [3] },
      { id: 'right', values: [4] },
    ],
  } as const;
  const layer = new GridWebGLLayer({
    style: { fillOpacity: 0, strokeOpacity: 1, strokeWidth: 2, legend },
  });
  const { map, view, target } = makeMap(layer);
  try {
    const result = aggregateGrid(
      {
        ...xy,
        points: [
          { x: 50, y: 50, properties: { val: 3 } },
          { x: 150, y: 50, properties: { val: 4 } },
        ],
      },
      options
    );
    await layer.setResult(result);
    view.setCenter([100, 50]);
    view.setRotation(Math.PI / 4);
    map.renderSync();
    checkFilteredPick(layer, map);
    checkOuterSelection(layer, map);
    const rotation = view.getRotation();
    const transactions = await verifyStrokeTransactions({ layer, map, target, probe });
    return {
      rotation,
      sharedHalfWidth: 1,
      exposedHalfWidth: 1,
      staleFrameIgnored: true,
      transactions,
    };
  } finally {
    map.removeLayer(layer);
    layer.dispose();
    map.setTarget(undefined);
    map.dispose();
    target.remove();
    probe.close();
  }
}

async function verifyCommittedIdentity(previous: GridWebGLLayer) {
  const { map, target } = makeMap(previous);
  const replacement = new GridWebGLLayer();
  try {
    const result = aggregateGrid(xy, options);
    let reports = 0;
    previous.once('error', () => reports++);
    previous.once('change', () => {
      throw new Error('change listener fault');
    });
    await previous.setResult(result);
    map.renderSync();
    const pixel = map.getPixelFromCoordinate([50, 50]);
    const oldKey = previous.pick(map, pixel).hits[0]?.featureKey;
    ensure(oldKey && reports === 1, 'Listener failure did not preserve the committed result');
    map.removeLayer(previous);
    map.addLayer(replacement);
    await replacement.setResult(result);
    map.renderSync();
    const currentKey = replacement.pick(map, pixel).hits[0]?.featureKey;
    ensure(currentKey && oldKey !== currentKey, 'Layer replacement reused feature identity');
    ensure(
      !replacement.canSelectCell({ ix: 0, iy: 0 }, oldKey),
      'Stale feature remained selectable'
    );
    ensure(
      replacement.canSelectCell({ ix: 0, iy: 0 }, currentKey),
      'Current feature cannot select'
    );
    return { listenerErrorReported: reports, selectionIsolated: true };
  } finally {
    map.removeLayer(replacement);
    replacement.dispose();
    map.setTarget(undefined);
    map.dispose();
    target.remove();
  }
}

let cancellation: {
  readonly layer: GridWebGLLayer;
  readonly task: Promise<void>;
  readonly consumed: () => number;
  readonly Native: typeof Worker;
};

function startGridCancellation() {
  const Native = Worker;
  let terminated = 0;
  window.Worker = class extends Native {
    override terminate() {
      terminated++;
      super.terminate();
    }
  };
  const layer = new GridWebGLLayer();
  const task = rejected(
    layer.setData({ kind: 'geojson-url', url: './held.geojson' }, options),
    'ABORTED'
  );
  cancellation = { layer, task, consumed: () => terminated, Native };
}

async function finishGridCancellation() {
  const { layer, task, consumed, Native } = cancellation;
  try {
    await rejected(layer.setStyle({ fillColor: '#f00' }), 'GRID_BUSY');
    const start = performance.now();
    layer.cancelPending();
    await task;
    const cancelMs = performance.now() - start;
    ensure(consumed() === 1, 'Cancelled worker did not terminate once');
    await layer.setData(xy, options);
    ensure(layer.getDataStats()?.acceptedCount === 1, 'Grid did not recover after cancellation');
    return { cancelMs, terminated: consumed(), accepted: layer.getDataStats()?.acceptedCount };
  } finally {
    layer.dispose();
    window.Worker = Native;
  }
}

Object.assign(window, { verifyGridLayer, startGridCancellation, finishGridCancellation });
