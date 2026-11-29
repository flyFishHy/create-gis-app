import { log } from 'node:console';
import { analyzeGeoJSON, generateLegends, matchLegendValue } from '@gis-kit/thematic';

const input = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { status: 'active', traffic: 15 }, geometry: null },
    { type: 'Feature', properties: { status: 'active', traffic: 25 }, geometry: null },
    { type: 'Feature', properties: { status: 'idle', traffic: 40 }, geometry: null },
  ],
};

const analysis = analyzeGeoJSON(input);
const result = generateLegends(input, {
  fields: {
    status: { title: '状态' },
    traffic: { title: '流量', classification: { method: 'equal-interval', classCount: 2 } },
  },
});

log(analysis.fields);
log(matchLegendValue(result.legends.traffic, 40));
