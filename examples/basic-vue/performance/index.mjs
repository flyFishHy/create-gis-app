/* global document, Option, navigator, innerWidth, innerHeight, devicePixelRatio, performance, fetch, URL, Blob */
import { summary } from './metrics.mjs';
import { workspace } from './workspace.mjs';
import { thematic } from './thematic.mjs';
import { realView, snapshot } from './snapshot.mjs';
import 'ol/ol.css';

const output = document.querySelector('#result');
const select = document.querySelector('select');
const button = document.querySelector('#run');
const download = document.querySelector('#download');
const map = document.querySelector('#map');
const updateProgress = (message) => {
  output.textContent = message;
};
const routes = {
  workspace,
  thematic: () => thematic(false),
  worker: () => thematic(true),
  transfer: () => thematic(true, false, true),
  sector: () => thematic(false, true),
  'sector-worker': () => thematic(true, true),
  snapshot: () =>
    snapshot((current) => {
      output.textContent = 'Running snapshot: ' + current;
    }),
  view: () => realView(map, updateProgress),
  pointer: () => realView(map, updateProgress, true),
  'pointer-pressure': () => realView(map, updateProgress, true, [[500, 1]]),
};
select.add(new Option('Thematic Worker', 'worker'));
select.add(new Option('Thematic Worker numeric buffer', 'transfer'));
select.add(new Option('Sector', 'sector'));
select.add(new Option('Sector Worker', 'sector-worker'));
select.add(new Option('Interactive OpenLayers', 'pointer'));
select.add(new Option('Interactive OpenLayers: 500 layers with legends', 'pointer-pressure'));
let url;
button.addEventListener('click', async () => {
  button.disabled = true;
  download.hidden = true;
  output.textContent = 'Running ' + select.value;
  const suite = select.value;
  try {
    const result = await routes[suite]();
    const payload = {
      suite,
      result,
      browser: navigator.userAgent,
      viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      heapSupported: typeof performance.memory?.usedJSHeapSize === 'number',
    };
    const artifact = await fetch('/__samples', { method: 'POST', body: JSON.stringify(payload) });
    if (!artifact.ok) throw new Error('Saving raw samples failed: HTTP ' + artifact.status);
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    download.href = url;
    download.download = 'phase1-' + suite + '.json';
    download.hidden = false;
    const keys = Object.groupBy(result, (row) =>
      [
        row.mode,
        row.count,
        row.schemes,
        row.size,
        row.scenario,
        row.kind,
        row.type,
        row.field,
        row.method,
      ]
        .filter((key) => key !== undefined)
        .join('/')
    );
    const stats = Object.fromEntries(
      Object.entries(keys).map(([key, rows]) => [
        key,
        {
          time: summary(
            rows.flatMap((row) =>
              [row.saveMs ?? row.totalMs ?? row.elapsed].filter(Number.isFinite)
            )
          ),
          meanCounts: rows[0]?.counts,
          frame: summary(rows.flatMap((row) => row.frames ?? [])),
          refresh: summary(rows.flatMap((row) => row.metrics?.refresh ?? [])),
        },
      ])
    );
    output.textContent = JSON.stringify({ ...payload, result: undefined, stats });
  } catch (error) {
    output.textContent = 'Failed: ' + error.stack;
  } finally {
    button.disabled = false;
  }
});
