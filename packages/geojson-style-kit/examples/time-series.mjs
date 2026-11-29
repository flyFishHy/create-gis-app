import { log } from 'node:console';
import { extractDataRecords, generateLegendFromRecords, matchLegendValue } from '@gis-kit/thematic';
const morning = '2026-10-28T10:00:00+08:00';
const noon = '2026-10-28T12:00:00+08:00';
const geojson = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'A',
      geometry: null,
      properties: {
        timeSeries: {
          [morning]: { availability: 80, failures: 4 },
          [noon]: { availability: 95, failures: 1 },
        },
      },
    },
    {
      type: 'Feature',
      id: 'B',
      geometry: null,
      properties: {
        timeSeries: {
          [morning]: { availability: 90, failures: 2 },
          [noon]: { availability: 100, failures: 0 },
        },
      },
    },
  ],
};
const source = {
  name: 'availability',
  path: ['properties', 'timeSeries'],
  iterate: [
    { over: 'entries', keyAs: 'time' },
    { over: 'entries', keyAs: 'metric' },
  ],
  metricKey: 'metric',
  where: { metric: { eq: 'availability' } },
};
const options = {
  title: '可用率 (%)',
  role: 'numeric',
  classification: { method: 'equal-interval', classCount: 2 },
};
// 固定色标使用全部时刻。样本数为 4，断点为 [80, 90, 100]。
const allTimes = extractDataRecords(geojson, source);
const fixed = generateLegendFromRecords(allTimes, options);
const atNoon = extractDataRecords(geojson, {
  ...source,
  where: { ...source.where, time: { eq: noon } },
});
// 时刻切换时复用固定断点，按 featureIndex 将颜色关联回原 Feature。
if (fixed.status === 'generated') {
  const matches = atNoon.records.map(({ featureIndex, value }) => ({
    featureIndex,
    match: matchLegendValue(fixed.legend, value),
  }));
  log(matches);
}
// 单时刻图例的样本数为 2，断点为 [95, 97.5, 100]。
const noonOnly = generateLegendFromRecords(atNoon, options);
log(noonOnly);
