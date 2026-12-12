import 'ol/ol.css';
import './temporal.css';
import { createTemporalGridWorkerDataset as open } from '@gis-kit/spatial-analysis/worker';
import type {
  GridWorkerInput,
  TemporalGridWorkerDataset,
  TemporalWorkerQueryResponse,
} from '@gis-kit/spatial-analysis/worker';
import type { TimeRange } from '@gis-kit/spatial-analysis';
import { config, generate, hour } from './temporal-fixture.js';
import {
  button,
  clear,
  display,
  fit,
  grid,
  inspect,
  label,
  map,
  paintLegend,
  select,
  style,
  ui,
} from './temporal-view.js';

const source = new URL('../../basic-vue/public/data/denver-drive-test.geojson', import.meta.url)
  .href;
const slider = ui('seek', HTMLInputElement);
const navigation = ui('navigation', HTMLFieldSetElement);
const styling = ui('style', HTMLFieldSetElement);
let session: TemporalGridWorkerDataset | undefined;
let controller: AbortController | undefined;
let committed: TemporalWorkerQueryResponse | undefined;
let desired: TimeRange | undefined;
let playing = false;
let timer: number | undefined;
let extent: TimeRange | null = null;
let origin = 0;
let step = hour;
let closed = false;
let first = true;

function showTimes() {
  display('desired', label(desired));
  display('committed', label(committed?.range));
}
function pause() {
  clearTimeout(timer);
  timer = undefined;
  playing = false;
  button('play').textContent = '播放';
}
function controls(busy: boolean) {
  navigation.disabled = !extent;
  button('prev').disabled = slider.valueAsNumber === 0;
  button('next').disabled = slider.value === slider.max;
  button('cancel').disabled = !busy;
  styling.disabled = busy || playing || !committed;
  select('step').disabled = !extent;
}
function begin(message: string) {
  controller?.abort();
  controller = new AbortController();
  display('status', message);
  controls(true);
  return controller.signal;
}
function failure(error: unknown) {
  pause();
  display(
    'status',
    '未切换至目标时间 · ' + (error instanceof Error ? error.message : String(error))
  );
}
function commit(value: TemporalWorkerQueryResponse) {
  committed = value;
  clear();
  showTimes();
  const { cellCount, inputCount } = value.result.stats;
  display('counts', inputCount.toLocaleString() + ' 点　/　' + cellCount.toLocaleString() + ' 格');
}
// Register before consumers can re-enter on change, not after their listeners.
let publish: (() => void) | undefined;
grid.on('change', () => publish?.());
async function render(value: TemporalWorkerQueryResponse, signal: AbortSignal) {
  const previous = grid.getDiagnostics().load;
  const current = () => {
    if (!signal.aborted && grid.getDiagnostics().load !== previous && committed !== value)
      commit(value);
  };
  publish = current;
  try {
    await grid.setResult(value.result, signal);
    if (!signal.aborted && committed !== value) commit(value);
  } finally {
    if (publish === current) publish = undefined;
  }
}
function schedule() {
  if (!playing) return;
  if (slider.value === slider.max || document.hidden) {
    pause();
    return;
  }
  timer = window.setTimeout(() => {
    timer = undefined;
    void move(1);
  }, 1000);
}
async function query(range: TimeRange) {
  if (!session || closed) return false;
  desired = range;
  showTimes();
  const signal = begin('正在查询并绘制…');
  try {
    const value = await session.query(range, { signal });
    signal.throwIfAborted();
    await render(value, signal);
    signal.throwIfAborted();
    if (first && value.result.stats.cellCount) {
      fit();
      first = false;
    }
    map.renderSync();
    const stats = session.getStats();
    display(
      'timing',
      JSON.stringify(
        { stats, open: session.openTimings, query: value.timings, grid: grid.getDiagnostics() },
        null,
        2
      )
    );
    const message = value.result.stats.cellCount ? '已更新' : '此时段无采样网格';
    display('status', stats.timeExtent ? message : '无有效时间数据');
    schedule();
    return true;
  } catch (error) {
    if (!signal.aborted) failure(error);
    return false;
  } finally {
    if (!signal.aborted) controls(false);
  }
}
function move(delta: number) {
  slider.valueAsNumber += delta;
  const start = origin + slider.valueAsNumber * step;
  return query({
    start,
    endExclusive: Math.min(start + step, extent?.endExclusive ?? start + step),
  });
}
function reset() {
  pause();
  step = Number(select('step').value) * 60000;
  origin = Math.floor((extent?.start ?? 0) / step) * step;
  slider.max = String(Math.max(0, Math.ceil(((extent?.endExclusive ?? 0) - origin) / step) - 1));
  slider.value = '0';
  return move(0);
}
async function load(input: GridWorkerInput, transferInput = false) {
  pause();
  session?.dispose();
  session = undefined;
  extent = null;
  desired = undefined;
  showTimes();
  const signal = begin('正在建立时间索引…');
  const time =
    input.kind === 'geojson-url'
      ? { field: 'measuredAt', format: 'iso8601' as const }
      : config.time;
  try {
    const next = await open(input, { ...config, time }, { signal, transferInput });
    if (signal.aborted) {
      next.dispose();
      return;
    }
    session = next;
    extent = next.getStats().timeExtent;
    first = true;
    await reset();
  } catch (error) {
    if (!signal.aborted) {
      failure(error);
      controls(false);
    }
  }
}
function openSample() {
  const size = Number(select('size').value);
  if (size === 5052) return load({ kind: 'geojson-url', url: source });
  return load(generate(size, select('time').value, select('space').value), true);
}
function toggle() {
  if (playing) {
    pause();
    controls(!button('cancel').disabled);
    return;
  }
  playing = true;
  button('play').textContent = '暂停';
  if (slider.value === slider.max) {
    slider.value = '0';
    void move(0);
  } else void move(1);
}
function cancel() {
  pause();
  controller?.abort();
  display('status', '已取消请求');
  controls(false);
}
async function changeStyle() {
  pause();
  const signal = begin('正在更新图例…');
  navigation.disabled = true;
  select('step').disabled = true;
  try {
    await style(signal);
    if (!signal.aborted) display('status', '已更新图例');
  } catch (error) {
    if (!signal.aborted) failure(error);
  } finally {
    if (!signal.aborted) controls(false);
  }
}
function close() {
  if (closed) return;
  closed = true;
  pause();
  controller?.abort();
  session?.dispose();
  session = undefined;
  committed = undefined;
  map.removeLayer(grid);
  grid.dispose();
  map.setTarget(undefined);
  map.dispose();
}
ui('open', HTMLFormElement).onsubmit = (event) => {
  event.preventDefault();
  void openSample();
};
select('size').onchange = () => {
  ui('synthetic', HTMLElement).hidden = select('size').value === '5052';
};
slider.oninput = () => {
  pause();
  void move(0);
};
select('step').onchange = reset;
select('metric').onchange = changeStyle;
select('zone').onchange = showTimes;
button('prev').onclick = () => {
  pause();
  void move(-1);
};
button('next').onclick = () => {
  pause();
  void move(1);
};
button('play').onclick = toggle;
button('cancel').onclick = cancel;
button('fit').onclick = fit;
map.on('singleclick', (event) => inspect(event.pixel, committed));
document.addEventListener('visibilitychange', () => {
  if (document.hidden && playing) toggle();
});
addEventListener('pagehide', close);
addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
paintLegend();
const ready = openSample();
if (location.search.includes('test')) {
  Object.assign(window, {
    temporal: {
      ready,
      grid,
      map,
      load,
      query,
      close,
      fit,
      inspect: (pixel: number[]) => inspect(pixel, committed),
      snapshot: () => committed,
      session: () => session,
      generate,
      playing: () => playing,
      timer: () => timer,
    },
  });
}
