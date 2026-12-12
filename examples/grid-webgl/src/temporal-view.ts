import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { GridWebGLLayer } from '@gis-kit/ol-extensions';
import type { TimeRange } from '@gis-kit/spatial-analysis';
import type { TemporalWorkerQueryResponse } from '@gis-kit/spatial-analysis/worker';

export function ui<T extends HTMLElement>(id: string, type: { new (): T }): T {
  const node = document.getElementById(id);
  if (!(node instanceof type)) throw Error('Missing ' + id);
  return node;
}
export const select = (id: string) => ui(id, HTMLSelectElement);
export const button = (id: string) => ui(id, HTMLButtonElement);
export function display(id: string, text: string) {
  ui(id, HTMLElement).textContent = text;
}
export function label(range?: TimeRange) {
  if (!range) return '—';
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone: select('zone').value,
    timeZoneName: 'shortOffset',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  });
  return '[' + format.format(range.start) + ', ' + format.format(range.endExclusive) + ')';
}

function legend(field: string) {
  const cuts: Record<string, number[]> = {
    meanRsrp: [-130, -108, -100, -91, -60],
    meanSinr: [-10, 0, 8, 16, 32],
    meanDownlinkMbps: [0, 20, 80, 160, 1000],
    pointCount: [1, 6, 13, 1000000],
  };
  const colors =
    field === 'pointCount'
      ? ['#bbf7d0', '#4ade80', '#15803d']
      : ['#dc2626', '#f97316', '#facc15', '#22c55e'];
  const limits = cuts[field];
  const ranges = colors.map((color, i) => ({
    color,
    min: limits[i],
    max: limits[i + 1],
    id: field + '-' + i,
    includeMax: i === colors.length - 1,
  }));
  return { type: 'interval' as const, field, ranges, noData: { color: '#94a3b8' } };
}
let active = legend('meanRsrp');
export const grid = new GridWebGLLayer({
  style: {
    legend: active,
    fillOpacity: 1,
    strokeWidth: 1,
    strokeOpacity: 0.55,
    strokeColor: '#e0f2fe',
  },
});
export const map = new Map({
  target: 'map',
  layers: [grid],
  view: new View({ center: [-11687000, 4828000], resolution: 160 }),
});
export function fit() {
  const bounds = grid.getGridBounds();
  if (bounds) map.getView().fit([...bounds], { padding: [28, 28, 28, 28], maxZoom: 18 });
}
export function clear() {
  display('cell', '单击网格查看指标和原始行号');
}
export function paintLegend() {
  const panel = ui('legend', HTMLElement);
  panel.replaceChildren();
  for (const rule of active.ranges) {
    const item = document.createElement('button');
    const swatch = document.createElement('i');
    swatch.style.background = rule.color;
    item.append(swatch, '[' + rule.min + ', ' + rule.max + (rule.includeMax ? ']' : ')'));
    item.setAttribute('aria-pressed', String(grid.getLegendFilter() === rule.id));
    item.onclick = () => {
      grid.setLegendFilter(grid.getLegendFilter() === rule.id ? undefined : rule.id);
      grid.setHighlight(null);
      clear();
      paintLegend();
    };
    panel.append(item);
  }
  const note = document.createElement('small');
  note.textContent = '灰色 · 无有效值';
  panel.append(note);
}
export async function style(signal: AbortSignal) {
  const field = select('metric');
  const next = legend(field.value);
  try {
    await grid.setStyle({ legend: next }, signal);
    active = next;
    if (!signal.aborted) {
      grid.setHighlight(null);
      clear();
      paintLegend();
    }
  } finally {
    field.value = active.field;
  }
}

export function inspect(pixel: number[], snapshot?: TemporalWorkerQueryResponse) {
  const hit = grid.pick(map, pixel).hits[0];
  grid.setHighlight(hit?.cell ?? null);
  if (!hit) {
    display('cell', '该位置没有可见网格。');
    return;
  }
  const members = grid.getCellMembers(hit.cell);
  const rows = Array.from(members?.slice(0, 20) ?? [], (row) => snapshot?.sourceRowIndices?.[row]);
  const { id, pointCount, metrics } = hit.cell;
  display('cell', JSON.stringify({ id, pointCount, sourceRows: rows, metrics }, null, 2));
  return { rows, hit };
}
