import { expect, it } from 'vitest';
import { initialLegendState } from '../src/layers/layer-legend-state.js';
import { planLayerUpdate } from '../src/layers/layer-update-plan.js';

it('plans inactive schemes and inherited visibility without changing the committed input', () => {
  const legend = initialLegendState({
    id: 'radio',
    type: 'test',
    legends: [
      {
        id: 'active',
        type: 'category',
        field: 'band',
        items: [{ id: 'one', label: 'One', values: [1] }],
      },
      {
        id: 'backup',
        type: 'category',
        field: 'band',
        items: [{ id: 'two', label: 'Two', values: [2] }],
      },
    ],
    activeLegendId: 'active',
  });
  const current = Object.freeze({
    id: 'radio',
    legend: Object.freeze(legend),
    style: undefined,
    inheritedVisible: false,
  });
  const patch = {
    visible: true,
    legends: legend.legends.map((scheme) =>
      scheme.id === 'backup' ? { ...scheme, title: 'Edited' } : scheme
    ),
  };
  const plan = planLayerUpdate(current, patch);
  expect(planLayerUpdate(current, patch)).toEqual(plan);
  expect(plan.enginePatch).toEqual({ visible: false });
  expect(plan.legend.legends[1]?.title).toBe('Edited');
  expect(current.legend.legends[1]?.title).toBeUndefined();
  expect(planLayerUpdate(current, { activeLegendId: 'backup' }).enginePatch.legend).toMatchObject({
    id: 'backup',
    layerId: 'radio',
    items: [{ values: [2] }],
  });
});
