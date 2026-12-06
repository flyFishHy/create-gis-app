import 'ol/ol.css';
import './style.css';
import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { defaults as standardInteractions } from 'ol/interaction/defaults.js';
import { GridWebGLLayer } from '@gis-kit/ol-extensions';
import type { GridLegend } from '@gis-kit/ol-extensions';
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import { demoLegend } from './demo-legend.js';
import { fixtureURL, geoJSON, gridOptions, origin, packedXY, rows } from './fixture.js';

function element<T extends HTMLElement>(id: string, type: { new (): T }): T {
  const match = document.getElementById(id);
  if (!(match instanceof type)) throw new Error('Missing UI element ' + id);
  return match;
}

const loadForm = element('load', HTMLFormElement);
const styleForm = element('style', HTMLFormElement);
const buttonCancel = element('cancel', HTMLButtonElement);
const buttonFit = element('reset', HTMLButtonElement);
const buttonClear = element('clear', HTMLButtonElement);
const status = element('status', HTMLParagraphElement);
const cells = element('cell', HTMLPreElement);
const timing = element('timing', HTMLPreElement);
const legendList = element('legend', HTMLDivElement);
const crs = 'EPSG:3857';
const grid = new GridWebGLLayer({ style: { fillColor: '#007c68' } });
const map = new Map({
  target: 'map',
  layers: [grid],
  view: new View({ center: [...origin], projection: crs, resolution: 160 }),
  interactions: standardInteractions({ altShiftDragRotate: true }),
});
let request = 0;
let working = false;
let elapsed = 0;
let selectedLegend: GridLegend | null = null;

function fit() {
  const bounds = grid.getGridBounds();
  if (bounds) map.getView().fit([...bounds], { padding: [32, 32, 32, 32], maxZoom: 18 });
}

function pending(value: boolean) {
  working = value;
  buttonCancel.disabled = !value;
  for (const control of styleForm.querySelectorAll('button,input,select')) {
    if (
      control instanceof HTMLInputElement ||
      control instanceof HTMLSelectElement ||
      control instanceof HTMLButtonElement
    ) {
      control.disabled = value;
    }
  }
  for (const control of legendList.querySelectorAll('button')) control.disabled = value;
}

function report() {
  const info = grid.getDiagnostics();
  timing.textContent = JSON.stringify(
    {
      points: grid.getDataStats()?.inputCount,
      cells: grid.getDataStats()?.cellCount,
      totalMs: elapsed ? Math.round(elapsed * 10) / 10 : undefined,
      ...info,
    },
    null,
    2
  );
}

function choices(value: GridLegend | null) {
  if (!value) return [];
  if (value.type === 'category')
    return value.items.map((rule) => ({
      id: rule.id,
      color: rule.color,
      label: rule.values.join('、'),
    }));
  return value.ranges.map((rule) => ({
    id: rule.id,
    color: rule.color,
    label: rule.min.toLocaleString() + ' – ' + rule.max.toLocaleString(),
  }));
}

function renderLegend() {
  const selected = grid.getLegendFilter();
  legendList.replaceChildren();
  for (const choice of choices(selectedLegend)) {
    const button = document.createElement('button');
    const marker = document.createElement('span');
    marker.className = 'swatch';
    marker.style.background = choice.color ?? grid.getBaseStyle().fillColor;
    button.append(marker, document.createTextNode(choice.label));
    button.setAttribute('aria-pressed', String(selected === choice.id));
    button.addEventListener('click', () => {
      if (working) return;
      grid.setLegendFilter(selected === choice.id ? undefined : choice.id);
      cells.textContent = '单击网格查看指标。';
      grid.setHighlight(null);
      renderLegend();
    });
    legendList.append(button);
  }
}

async function applyStyle(settings: FormData) {
  const field = String(settings.get('field'));
  const legend = demoLegend(
    grid.getFieldObservations(field) ?? [],
    field,
    String(settings.get('method'))
  );
  await grid.setStyle({
    legend,
    fillColor: String(settings.get('fill')),
    fillOpacity: Number(settings.get('alpha')),
    strokeColor: String(settings.get('stroke')),
    strokeWidth: Number(settings.get('width')),
    strokeOpacity: settings.has('outline') ? 1 : 0,
  });
  grid.setOpacity(Number(settings.get('opacity')));
  const dpr = settings.get('dpr');
  map.setPixelRatio(dpr === 'native' ? window.devicePixelRatio : Number(dpr));
  selectedLegend = legend;
  renderLegend();
  report();
}

async function open(settings: FormData) {
  const size = Number(settings.get('size'));
  const distribution = String(settings.get('distribution'));
  const cellSize = Number(settings.get('cellSize'));
  const config = gridOptions(cellSize, settings.has('membership'));
  const mode = settings.get('mode');
  if (mode === 'url') {
    await grid.setData({ kind: 'geojson-url', url: fixtureURL(size, distribution, 50) }, config);
    return;
  }
  const input = rows(size, distribution);
  if (mode === 'result') {
    await grid.setResult(aggregateGrid({ kind: 'xy', crs, points: input }, config));
  } else if (mode === 'inline') {
    await grid.setData({ kind: 'geojson', data: geoJSON(input) }, config);
  } else {
    await grid.setData(packedXY(input), config, { transferInput: true });
  }
}

function failure(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

loadForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const current = ++request;
  const styling = new FormData(styleForm);
  pending(true);
  status.textContent = '正在聚合并准备渲染…';
  const started = performance.now();
  try {
    await open(new FormData(loadForm));
    if (current !== request) return;
    elapsed = performance.now() - started;
    await applyStyle(styling);
    if (current !== request) return;
    fit();
    map.renderSync();
    cells.textContent = '单击网格查看指标。';
    report();
    status.textContent = `聚合完成 · ${grid.getDataStats()?.cellCount.toLocaleString()} 格`;
  } catch (error) {
    if (current === request) status.textContent = failure(error);
  } finally {
    if (current === request) pending(false);
  }
});

styleForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (working) return;
  const styling = new FormData(styleForm);
  pending(true);
  try {
    await applyStyle(styling);
  } catch (error) {
    status.textContent = failure(error);
  } finally {
    pending(false);
  }
});

buttonCancel.addEventListener('click', () => {
  request++;
  grid.cancelPending();
  pending(false);
  status.textContent = '已取消';
});
buttonFit.addEventListener('click', fit);
buttonClear.addEventListener('click', () => {
  grid.setHighlight(null);
  cells.textContent = '单击网格查看指标。';
});
map.on('singleclick', (event) => {
  const hit = grid.pick(map, event.pixel).hits[0];
  grid.setHighlight(hit?.cell ?? null);
  if (!hit) {
    cells.textContent = '该位置没有可见网格。';
    return;
  }
  const members = grid.getCellMembers(hit.cell);
  cells.textContent = JSON.stringify(
    { ...hit.cell, memberRows: members && Array.from(members.subarray(0, 20)) },
    null,
    2
  );
});
map.on('moveend', report);
addEventListener('pagehide', (event) => {
  if (event instanceof PageTransitionEvent && event.persisted) {
    grid.cancelPending();
    return;
  }
  map.removeLayer(grid);
  grid.dispose();
  map.setTarget(undefined);
  map.dispose();
});
document.body.dataset.gridReady = 'true';
