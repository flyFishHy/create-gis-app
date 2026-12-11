import type { GISAppConfig, LayerLegendEntry } from '@gis-kit/gis-core';
import type { GridLayerConfig } from '@gis-kit/ol-extensions-plugins';
import { fromLonLat } from 'ol/proj.js';

function interval(
  id: string,
  title: string,
  field: string,
  ranges: NonNullable<LayerLegendEntry['ranges']>
): LayerLegendEntry {
  return { id, title, field, type: 'interval', ranges };
}

const legends: readonly LayerLegendEntry[] = [
  {
    id: 'uniform',
    title: '单色网格',
    type: 'category',
    useLayerStyle: true,
    items: [{ id: 'cell', label: '路测网格', symbol: 'fill' }],
  },
  interval('rsrp', '平均 RSRP（dBm）', 'meanRsrp', [
    { id: 'weak', min: -130, max: -108, label: '弱覆盖', color: '#dc2626' },
    { id: 'fair', min: -108, max: -100, label: '一般', color: '#f97316' },
    { id: 'good', min: -100, max: -91, label: '良好', color: '#facc15' },
    { id: 'strong', min: -91, max: -60, label: '强覆盖', color: '#22c55e' },
  ]),
  interval('sinr', '平均 SINR（dB）', 'meanSinr', [
    { id: 'poor', min: -10, max: 0, label: '干扰偏高', color: '#dc2626' },
    { id: 'moderate', min: 0, max: 8, label: '一般', color: '#fb923c' },
    { id: 'stable', min: 8, max: 16, label: '良好', color: '#38bdf8' },
    { id: 'clean', min: 16, max: 32, label: '干扰较低', color: '#2dd4bf' },
  ]),
  {
    ...interval('downlink', '平均下行速率（Mbps）', 'meanDownlinkMbps', [
      { id: 'slow', min: 0, max: 20, label: '低于 20', color: '#f97316' },
      { id: 'medium', min: 20, max: 80, label: '20–80', color: '#facc15' },
      { id: 'fast', min: 80, max: 160, label: '80–160', color: '#38bdf8' },
      { id: 'very-fast', min: 160, max: 1000, label: '160 及以上', color: '#2563eb' },
    ]),
    noData: { id: 'missing', label: '缺少吞吐量记录', color: '#94a3b8' },
  },
  interval('density', '采样点数', 'pointCount', [
    { id: 'few', min: 1, max: 6, label: '1–5', color: '#bbf7d0' },
    { id: 'medium', min: 6, max: 13, label: '6–12', color: '#4ade80' },
    { id: 'many', min: 13, max: 1000, label: '13 及以上', color: '#15803d' },
  ]),
];

const grid: GridLayerConfig = {
  id: 'radio-grid',
  type: 'grid-webgl',
  title: '路测覆盖网格',
  zIndex: 40,
  source: { type: 'url', url: './data/denver-drive-test.geojson' },
  options: {
    opacity: 0.84,
    grid: { crs: 'EPSG:3857', cellSize: 100, origin: [0, 0] },
    metrics: [
      { id: 'meanRsrp', field: 'rsrpDbm', operation: 'avg' },
      { id: 'minRsrp', field: 'rsrpDbm', operation: 'min' },
      { id: 'meanSinr', field: 'sinrDb', operation: 'avg' },
      { id: 'meanDownlinkMbps', field: 'downlinkMbps', operation: 'avg' },
    ],
  },
  style: {
    fillColor: '#0e7490',
    fillOpacity: 0.9,
    strokeColor: '#e0f2fe',
    strokeOpacity: 0.55,
    strokeWidth: 1,
  },
  legends,
  activeLegendId: 'rsrp',
  defaultLegendId: 'uniform',
};

export function gridDemoConfig(config: GISAppConfig): GISAppConfig {
  const [x, y] = fromLonLat([-104.9915, 39.737]);
  const context = (config.layers ?? [])
    .filter(({ id }) => id !== 'states')
    .map((layer) => ({ ...layer, visible: false }));
  return {
    ...config,
    title: { ...config.title, content: '丹佛路测工作台', subtitle: '模拟无线覆盖与采样' },
    map: { ...config.map, center: [x, y], zoom: 14.4 },
    layers: [grid, ...context],
  };
}
