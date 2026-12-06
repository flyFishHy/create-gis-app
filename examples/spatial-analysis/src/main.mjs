import { readGridCell } from '@gis-kit/spatial-analysis';
import { createGridWorkerClient } from '@gis-kit/spatial-analysis/worker';
import { fixture, options } from '../../../packages/spatial-analysis/test/fixture.mjs';
import { execute, datasetURL } from './run.mjs';
import { legendFor } from './theme.mjs';
import './style.css';

if (new URLSearchParams(location.search).has('verify')) await import('./browser-cases.mjs');

const client = createGridWorkerClient();
const form = document.querySelector('form');
const status = document.querySelector('#status');
const summary = document.querySelector('#summary');
const cancel = document.querySelector('#cancel');
let sequence = 0;

cancel.addEventListener('click', () => {
  sequence++;
  client.cancel();
  cancel.disabled = true;
  status.textContent = '已取消';
});

window.addEventListener('pagehide', () => client.cancel());

async function displayRun(event) {
  event.preventDefault();
  const id = ++sequence;
  const values = new FormData(form);
  const size = Number(values.get('size'));
  const distribution = String(values.get('distribution'));
  const mode = String(values.get('mode'));
  const settings = options(
    Number(values.get('metrics')),
    values.has('membership') ? 'indices' : 'none'
  );
  settings.grid = { ...settings.grid, cellSize: Number(values.get('cellSize')) };
  client.cancel();
  status.textContent = '运行中…';
  summary.textContent = '';
  cancel.disabled = !mode || mode === 'sync';
  try {
    const queued =
      mode === 'url'
        ? { kind: 'geojson-url', url: datasetURL(size, distribution) }
        : fixture(size, distribution, true).input;
    const { result, timings } = await execute(client, mode, queued, settings);
    if (id !== sequence) return;
    const legend = legendFor(result, 'meanRsrp', 'quantile');
    const statistics = legend.status === 'generated' ? legend.legend.statistics : legend.statistics;
    const cells = Array.from({ length: Math.min(20, result.stats.cellCount) }, (_, row) =>
      readGridCell(result, row)
    );
    summary.textContent = JSON.stringify(
      { stats: result.stats, timings, legend: { status: legend.status, statistics }, cells },
      null,
      2
    );
    status.textContent = '聚合完成';
  } catch (error) {
    if (id === sequence) status.textContent = `${error.code ?? '错误'} · ${error.message}`;
  } finally {
    if (id === sequence) cancel.disabled = true;
  }
}
form.addEventListener('submit', displayRun);
