import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import Legend from '../src/components/Legend.vue';
import LegendColor from '../src/components/LegendColor.vue';
import LegendSwatch from '../src/components/LegendSwatch.vue';
import { layerSymbol } from '../src/features/legend/layer-symbol.js';

const outlineStyle = {
  strokeColor: '#c11c43',
  strokeWidth: 9,
  strokeOpacity: 0.7,
  lineDash: 'dashed' as const,
};

it('uses the thematic fill and a neutral border for legend polygons, and keeps the actual outline in preview', () => {
  const layerStyle = { ...outlineStyle, fillColor: '#335577', fillOpacity: 0.35 };
  const legend = mount(LegendSwatch, { props: { color: '#f1bb66', layerStyle } });
  const preview = mount(LegendSwatch, { props: { mode: 'preview', layerStyle } });
  expect(legend.get('rect').attributes()).toMatchObject({
    fill: '#f1bb66',
    'fill-opacity': '0.35',
    stroke: expect.stringContaining('--gis-ui-legend-symbol-border'),
    'stroke-width': '1',
    rx: '2.5',
  });
  expect(legend.get('rect').attributes('stroke-dasharray')).toBeUndefined();
  expect(preview.get('svg').attributes()).toMatchObject({
    fill: '#335577',
    stroke: '#c11c43',
    'stroke-width': '9',
    'stroke-dasharray': '8 5',
  });
});

it('distinguishes transparent fills from opaque RGB values and preserves a readable outline', async () => {
  const legend = mount(LegendSwatch, { props: { layerStyle: outlineStyle, color: '#ff000000' } });
  expect(legend.get('rect').attributes()).toMatchObject({
    fill: 'none',
    stroke: '#c11c43',
    'stroke-width': '2',
    'stroke-dasharray': '4 2',
  });
  await legend.setProps({ color: 'rgb(255, 0, 0)' });
  expect(legend.get('rect').attributes('fill')).toBe('rgb(255, 0, 0)');
});

it('shares the standardized shapes between rule swatches, no-data and interactive color controls', () => {
  const legend = mount(Legend, {
    props: {
      definitions: [
        {
          id: 'one',
          type: 'category',
          field: 'kind',
          items: [{ id: 'a', label: 'A', color: '#ffa500' }],
          noData: { id: 'missing', label: 'Missing', color: '#aaaaaa' },
        },
      ],
      styles: { one: { ...outlineStyle, pointRadius: 18 } },
      symbols: { one: 'circle' },
    },
  });
  const circles = legend.findAll('circle');
  expect(circles.map((circle) => circle.attributes('r'))).toEqual(['7.5', '7.5']);
  expect(legend.findAll('.gis-ui-legend-items li').map((row) => row.text())).toEqual([
    'A',
    'Missing',
  ]);
  const picker = mount(LegendColor, {
    props: {
      mode: 'legend',
      symbol: layerSymbol({
        getMetadata: () => ({}),
        getStyleDescriptor: () => ({ symbol: 'sector', editableProperties: [] }),
      }),
      modelValue: '#ffa500',
      label: 'Color',
    },
  });
  expect(picker.get('svg path').attributes('fill')).toBe('#ffa500');
  const line = mount(LegendSwatch, {
    props: { layerStyle: outlineStyle, symbol: 'line', color: '#39f' },
  });
  expect(line.get('line').attributes()).toMatchObject({
    stroke: '#39f',
    'stroke-width': '2',
    'stroke-dasharray': '4 2',
  });
});
