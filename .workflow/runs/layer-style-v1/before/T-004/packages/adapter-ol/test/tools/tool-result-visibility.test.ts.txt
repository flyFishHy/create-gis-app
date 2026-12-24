import Modify from 'ol/interaction/Modify.js';
import VectorSource from 'ol/source/Vector.js';
import { expect, it, vi } from 'vitest';
import { red, routes, setup } from './tool-result-fixture.js';

it('hides distance labels with time-filtered geometry', async () => {
  const { app, map, styles, tools } = await setup(true);
  expect(tools.get('measure-b')).toBeDefined();
  const overlays = map.getOverlays();
  expect(overlays.getLength()).toBe(2);
  const time = Date.parse('2026-12-01T00:00:00Z');
  app.layers.get('routes')?.setTimeFilter({ field: 'observed_at', start: time, end: time });
  await Promise.resolve();
  expect(styles('measure-b')).toEqual([]);
  expect(overlays.getLength()).toBe(0);
});

const category = {
  type: 'category',
  field: 'kind',
  title: 'Routes',
  items: [
    { id: 'a', label: 'A', values: ['A'], color: '#ff0000' },
    { id: 'b', label: 'B', values: ['B'], color: '#00ff00' },
  ],
} as const;
const time = (day: number) => {
  const t = Date.UTC(2026, 11, day);
  return { field: 'observed_at', start: t, end: t };
};
it('cancels an edit once its result is filtered out', async () => {
  const { app, map, tools } = await setup(true);
  tools.select('measure-b');
  await app.interactions.activateTool('modify-result');
  const active = () =>
    map
      .getInteractions()
      .getArray()
      .some((i) => i instanceof Modify);
  expect(active()).toBe(true);
  app.layers.get('routes')?.setTimeFilter(time(1));
  await Promise.resolve();
  expect(tools.selected()).toBeUndefined();
  expect(active()).toBe(false);
});

it('intersects filters and rechecks the same scheme after a rule change', async () => {
  const { app, map, tools, styles } = await setup(true);
  const layer = app.layers.get('routes');
  if (!layer) throw Error('Missing routes');
  const overlays = map.getOverlays();
  const visible = async (show: boolean) => {
    await Promise.resolve();
    expect(styles('measure-b').length > 0).toBe(show);
    expect(overlays.getLength()).toBe(show ? 2 : 0);
  };
  tools.select('measure-b');
  await layer.update({ style: { ...red, strokeOpacity: 0.5 } });
  tools.select(undefined);
  expect(styles('measure-b')[0]?.getStroke()?.getColor()).toEqual([239, 68, 68, 0.5]);
  await layer.update({ legend: category });
  expect(styles('measure-b')[0]?.getStroke()?.getColor()).toEqual([0, 255, 0, 0.5]);
  layer.setLegendFilter('a');
  await visible(false);
  layer.setTimeFilter(time(2));
  await visible(false);
  layer.setLegendFilter(undefined);
  await visible(true);
  layer.setTimeFilter(time(1));
  await visible(false);
  layer.setTimeFilter(undefined);
  layer.setLegendFilter('b');
  await visible(true);
  await layer.update({
    legend: { ...category, items: [category.items[0], { ...category.items[1], values: ['C'] }] },
  });
  await visible(false);
  await layer.update({ legend: null });
  await visible(true);
});

it('does not rescan on visibility or rebuild visible labels on positive opacity changes', async () => {
  const { app, map, find } = await setup(true);
  const { layer, feature } = find('measure-b');
  const source = layer.getSource();
  if (!source) throw Error('No source');
  const scan = vi.spyOn(source, 'getFeatures');
  const add = vi.spyOn(map, 'addOverlay');
  const set = vi.spyOn(feature, 'setStyle');
  const overlays = map.getOverlays();
  layer.setOpacity(0.2);
  layer.setOpacity(0.3);
  expect(add).not.toHaveBeenCalled();
  layer.setOpacity(0);
  expect(overlays.getLength()).toBe(0);
  layer.setVisible(false);
  layer.setOpacity(1);
  expect(overlays.getLength()).toBe(0);
  layer.setVisible(true);
  expect(overlays.getLength()).toBe(2);
  expect(scan).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
  const runtime = app.layers.get('routes');
  if (!runtime) throw Error('Missing routes');
  vi.spyOn(layer, 'setOpacity').mockImplementationOnce(() => {
    throw Error('opacity');
  });
  await expect(
    runtime.update({ style: { strokeWidth: 9 }, legend: category, options: { opacity: 0.25 } })
  ).rejects.toThrow();
  expect(runtime.style?.strokeWidth).toBe(5);
  expect(overlays.getLength()).toBe(2);
});

it('rejects invalid units or values and removes bindings on native source replacement', async () => {
  const { app, map, find, tools } = await setup(true);
  const data = app.data.get('layer:routes');
  if (!data) throw Error('Missing data');
  const overlays = map.getOverlays();
  for (const metric of [
    { value: 1, unit: 'm²' },
    { value: 'bad', unit: 'm' },
  ]) {
    data.update({
      type: 'FeatureCollection',
      features: routes.map((row) => ({ ...row, properties: { ...row.properties, ...metric } })),
    });
    expect(overlays.getLength()).toBe(0);
  }
  data.update({ type: 'FeatureCollection', features: routes });
  expect(overlays.getLength()).toBe(2);
  const { layer, feature } = find('measure-b');
  app.layers.get('routes')?.setTimeFilter(time(2));
  layer.setSource(new VectorSource());
  await Promise.resolve();
  expect(tools.get('measure-b')).toBeUndefined();
  expect(feature.getStyleFunction()).toBeUndefined();
  expect(overlays.getLength()).toBe(0);
});
