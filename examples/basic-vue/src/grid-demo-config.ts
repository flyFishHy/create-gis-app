import type { GISAppConfig } from '@gis-kit/gis-core';
import type { GridLayerConfig } from '@gis-kit/ol-extensions-plugins';

const grid: GridLayerConfig = {
  id: 'radio-grid',
  type: 'grid-webgl',
  title: '采样网格',
  zIndex: 25,
  source: { type: 'url', url: './data/cells.geojson' },
  options: {
    opacity: 0.8,
    grid: { crs: 'EPSG:3857', cellSize: 250, origin: [0, 0] },
    metrics: [
      { id: 'meanFrequency', field: 'frequency', operation: 'avg' },
      { id: 'maxFrequency', field: 'frequency', operation: 'max' },
    ],
  },
  style: {
    fillColor: '#0e7490',
    fillOpacity: 0.72,
    strokeColor: '#e0f2fe',
    strokeOpacity: 0.55,
    strokeWidth: 1,
  },
  legends: [
    {
      id: 'uniform',
      title: '单色网格',
      type: 'category',
      useLayerStyle: true,
      items: [{ id: 'cell', label: '采样网格', symbol: 'fill' }],
    },
    {
      id: 'frequency',
      title: '平均频点',
      type: 'interval',
      field: 'meanFrequency',
      ranges: [
        { id: 'low', min: 0, max: 2000, label: '低于 2000', color: '#818cf8' },
        { id: 'high', min: 2000, max: 3600, label: '2000 及以上', color: '#22d3ee' },
      ],
    },
    {
      id: 'density',
      title: '采样点数',
      type: 'interval',
      field: 'pointCount',
      ranges: [
        { id: 'few', min: 1, max: 13, label: '1–12', color: '#86efac' },
        { id: 'many', min: 13, max: 1000, label: '13 及以上', color: '#16a34a' },
      ],
    },
  ],
  activeLegendId: 'frequency',
  defaultLegendId: 'uniform',
};

export function gridDemoConfig(config: GISAppConfig): GISAppConfig {
  return {
    ...config,
    map: { ...config.map, center: [-11688550, 4826700], zoom: 14.5 },
    layers: [...(config.layers ?? []).filter(({ id }) => id !== 'states'), grid],
  };
}
