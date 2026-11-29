import 'ol/ol.css';
import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { unByKey } from 'ol/Observable.js';
import { fromLonLat } from 'ol/proj.js';
import { SectorWebGLLayer } from '@joinmap/ol-extensions';

const [x, y] = fromLonLat([108.95, 34.26]);
const dataset = document.querySelector<HTMLSelectElement>('#dataset')!;
const message = document.getElementById('message');
const hitsPanel = document.getElementById('hits');
const hitsList = hitsPanel?.querySelector('ul');
const hitsTitle = document.getElementById('hits-title');
const visibleHitLimit = 100;
const samples = {
  small: { url: 'cells.geojson', resolution: 2.5 },
  dense: { url: 'generated/cells-200000.geojson', resolution: 22 },
};
type Sample = keyof typeof samples;

try {
  const layer = new SectorWebGLLayer({
    fields: { id: 'cellId', azimuth: 'azimuth', frequency: 'frequency' },
    geometry: { angles: [45] },
    style: {
      legend: {
        type: 'category',
        field: 'frequency',
        items: [
          { value: 3500, color: '#f79219' },
          { value: 2600, color: '#14a18c' },
          { value: 1800, color: '#1f7acc' },
        ],
      },
    },
  });
  const map = new Map({
    target: 'map',
    layers: [layer],
    view: new View({ center: [x, y], resolution: 2.5 }),
  });
  const clickKey = map.on('singleclick', (event) => {
    const { hits } = layer.pick(map, event.pixel);
    const first = hits[0];
    layer.setHighlight(first?.recordId ?? null);
    if (!hitsList || !hitsPanel) return;
    const buttons: HTMLButtonElement[] = [];
    hitsList.replaceChildren();
    hitsPanel.hidden = hits.length === 0;
    if (hitsTitle) {
      const count = hits.length.toLocaleString('zh-CN');
      hitsTitle.textContent =
        hits.length > visibleHitLimit
          ? `命中 ${count} 条，显示前 ${visibleHitLimit} 条`
          : `命中 ${count} 条工参`;
    }
    for (const hit of hits.slice(0, visibleHitLimit)) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `${hit.recordId} · ${hit.frequency} · ${hit.azimuth}°`;
      button.setAttribute('aria-pressed', String(hit === first));
      button.addEventListener('click', () => {
        layer.setHighlight(hit.recordId);
        for (const candidate of buttons) {
          candidate.setAttribute('aria-pressed', String(candidate === button));
        }
      });
      buttons.push(button);
      item.append(button);
      hitsList.append(item);
    }
  });

  let current: Sample | undefined;
  let request = 0;
  async function loadSample(sample: Sample) {
    const version = ++request;
    if (message) message.textContent = '正在加载工参数据…';
    const { url, resolution } = samples[sample];
    try {
      await layer.setData(new URL(url, document.baseURI).href);
      if (version !== request) return;
      current = sample;
      layer.setHighlight(null);
      hitsList?.replaceChildren();
      if (hitsPanel) hitsPanel.hidden = true;
      map.getView().setCenter([x, y]);
      map.getView().setResolution(resolution);
      const stats = layer.getDataStats();
      if (message && stats) {
        message.textContent = `${stats.input.toLocaleString('zh-CN')} 条工参 · ${stats.instances.toLocaleString('zh-CN')} 个扇形。点击扇形查看工参，Alt + Shift 拖动旋转。`;
      }
    } catch (error) {
      if (version !== request) return;
      if (current) dataset.value = current;
      if (message) message.textContent = error instanceof Error ? error.message : String(error);
    }
  }

  const onSampleChange = () => void loadSample(dataset.value === 'dense' ? 'dense' : 'small');
  dataset.addEventListener('change', onSampleChange);
  const initial =
    new URLSearchParams(location.search).get('dataset') === 'dense' ? 'dense' : 'small';
  dataset.value = initial;
  void loadSample(initial);

  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    request++;
    dataset.removeEventListener('change', onSampleChange);
    unByKey(clickKey);
    map.removeLayer(layer);
    layer.dispose();
    map.dispose();
  });
} catch (error) {
  if (message) message.textContent = error instanceof Error ? error.message : String(error);
}
