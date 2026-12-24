import Style from 'ol/style/Style.js';
import Stroke from 'ol/style/Stroke.js';
import MultiPoint from 'ol/geom/MultiPoint.js';
import LineString from 'ol/geom/LineString.js';
import CircleStyle from 'ol/style/Circle.js';
import { expect, it, vi } from 'vitest';
import { red, result, setup } from './tool-result-fixture.js';

it.each(['draw-line', 'measure-distance'])(
  'renders the saved stroke on existing %s results',
  async (tool) => {
    const { app, tools, styles } = await setup();
    await tools.importResults([result('line', tool)]);
    await app.layers.update('ol-tools:' + tool, { style: red });
    expect(styles('line')[0]?.getStroke()?.getWidth()).toBe(5);
    expect(styles('line')[0]?.getStroke()?.getLineDash()).toEqual([8, 5]);
  }
);

it('shares the explicit layer with ordinary lines and imported drawings', async () => {
  const { tools, styles, find } = await setup(true);
  expect(tools.get('measure-b')).toBeDefined();
  await tools.importResults([result('draw', 'draw-line')]);
  expect(find('route-a').feature.getStyleFunction()).toBeUndefined();
  for (const id of ['route-a', 'measure-b', 'draw'])
    expect(styles(id)[0]?.getStroke()?.getWidth()).toBe(5);
});

function checkAngle(styles: Style[]) {
  const arc = styles.find((s) => s.getGeometry() instanceof LineString);
  expect(arc?.getStroke()?.getLineDash()).toEqual([8, 5]);
  expect(arc?.getStroke()?.getWidth()).toBe(5);
}
const polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [500, 0],
      [500, 500],
      [0, 0],
    ],
    [
      [200, 50],
      [300, 50],
      [300, 100],
      [200, 50],
    ],
  ],
};
it('uses a single point or polygon symbol and only decorates measurements', async () => {
  const { app, tools, styles, find } = await setup();
  await tools.importResults([
    result('pt', 'draw-point', { type: 'Point', coordinates: [0, 0] }),
    result('poly', 'draw-polygon', polygon),
    result('area', 'measure-area', polygon),
    result('angle', 'measure-angle'),
  ]);
  const custom = { ...red, pointRadius: 8, fillColor: '#0000ff', fillOpacity: 0.4 };
  for (const { toolId } of tools.list())
    await app.layers.update('ol-tools:' + toolId, { style: custom });
  expect(styles('pt')).toHaveLength(1);
  const marker = styles('pt')[0]?.getImage();
  if (!(marker instanceof CircleStyle)) throw Error('Missing marker');
  expect(marker.getRadius()).toBe(8);
  expect(styles('poly')).toHaveLength(1);
  for (const id of ['poly', 'area'])
    expect(styles(id)[0]?.getFill()?.getColor()).toEqual([0, 0, 255, 0.4]);
  const vertices = styles('area')
    .map((s) => s.getGeometryFunction()(find('area').feature))
    .find((g) => g instanceof MultiPoint);
  expect(vertices?.getCoordinates()).toHaveLength(6);
  checkAngle(styles('angle'));
  expect(tools.get('angle')?.unit).toBe('°');
});

it('resolves once, preserves frozen styles and never revives a transparent stroke', async () => {
  const { find, styles } = await setup(true);
  const { layer } = find('measure-b');
  const outer = new Style({ stroke: new Stroke({ color: 'blue' }) });
  const inner = new Style({ stroke: new Stroke({ color: [255, 0, 0, 0] }) });
  const primary = [outer, inner];
  Object.freeze(primary);
  const resolve = vi.fn(() => primary);
  layer.setStyle(resolve);
  const drawn = styles('measure-b');
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(drawn).toHaveLength(3);
  expect(drawn[0]).toBe(outer);
  expect(drawn[1]).toBe(inner);
  const vertex = drawn[2]?.getImage();
  if (!(vertex instanceof CircleStyle)) throw Error('Missing vertex');
  expect(vertex.getFill()?.getColor()).toEqual([255, 0, 0, 0]);
  layer.setStyle(() => []);
  expect(styles('measure-b')).toEqual([]);
  layer.setStyle(() => new Style());
  expect(styles('measure-b')).toHaveLength(1);
});

it('releases superseded styles without overwriting a later external owner', async () => {
  const { app, tools, styles, find } = await setup();
  await tools.importResults([result('one'), result('two')]);
  const old = find('one').feature;
  const foreign = new Style();
  find('two').feature.setStyle(foreign);
  const two = find('two').feature;
  await app.layers.update('ol-tools:measure-distance', { style: red });
  await tools.importResults([result('three')]);
  expect(old.getStyleFunction()).toBeUndefined();
  expect(two.getStyle()).toBe(foreign);
  tools.updateGeometry('one', {
    type: 'LineString',
    coordinates: [
      [0, 0],
      [20, 20],
    ],
  });
  for (const id of ['one', 'two', 'three']) expect(styles(id)[0]?.getStroke()?.getWidth()).toBe(5);
  await expect(tools.importResults([result('two')])).rejects.toThrow();
  expect(styles('two')[0]?.getStroke()?.getWidth()).toBe(5);
});
