import { expect, it, vi } from 'vitest';
import { red, result, setup } from './tool-result-fixture.js';
const token = '--gis-map-measurement-color';
const id = 'ol-tools:measure-distance';

it('follows only unedited instances across apps, including after rollback', async () => {
  const a = await setup(),
    b = await setup();
  a.host.style.setProperty(token, '#112233');
  await Promise.all([a.tools.importResults([result('a')]), b.tools.importResults([result('b')])]);
  const layer = a.app.layers.get(id);
  if (!layer) throw Error('Missing layer');
  expect(layer.style?.strokeColor).toBe('#112233');
  const version = layer.version;
  vi.spyOn(a.find('a').layer, 'setOpacity').mockImplementationOnce(() => {
    throw Error('opacity failure');
  });
  await expect(layer.update({ style: red, options: { opacity: 0.5 } })).rejects.toThrow();
  expect(layer.style?.strokeColor).toBe('#112233');
  await layer.update({ title: 'renamed' });
  await expect(layer.update({ expectedVersion: version, style: red })).rejects.toThrow();
  a.host.style.setProperty(token, '#223344');
  a.host.style.setProperty(token, '#334455');
  await vi.waitFor(() => expect(layer.style?.strokeColor).toBe('#334455'));
  expect(b.app.layers.get(id)?.style?.strokeColor).toBe('#3b82f6');
  await layer.update({ style: { ...layer.style, strokeWidth: 7 } });
  await a.tools.importResults([result('control', 'draw-line')]);
  a.host.style.setProperty(token, '#445566');
  await vi.waitFor(() =>
    expect(a.app.layers.get('ol-tools:draw-line')?.style?.strokeColor).toBe('#445566')
  );
  expect(layer.style).toMatchObject({ strokeColor: '#334455', strokeWidth: 7 });
});

it('keeps first writes when the color changes during concurrent target creation', async () => {
  const { app, tools, host } = await setup();
  const stop = app.layers.subscribe((event) => {
    if (event.type === 'add') host.style.setProperty(token, '#abc123');
  });
  try {
    await Promise.all([
      tools.importResults([result('first')]),
      tools.importResults([result('second')]),
    ]);
    expect(
      tools
        .list()
        .map((item) => item.id)
        .sort()
    ).toEqual(['first', 'second']);
    await vi.waitFor(() => expect(app.layers.get(id)?.style?.strokeColor).toBe('#abc123'));
  } finally {
    stop();
  }
});

it('rejects an obsolete theme write after a user save', async () => {
  const { app, tools, host } = await setup();
  await tools.importResults([result('first')]);
  const layer = app.layers.get(id);
  if (!layer) throw Error('Missing layer');
  const update = layer.update.bind(layer);
  const pending = vi.spyOn(layer, 'update').mockImplementationOnce(async (patch) => {
    await update({ style: red });
    await update(patch);
  });
  host.style.setProperty(token, '#999999');
  await vi.waitFor(() => expect(pending).toHaveBeenCalledTimes(1));
  expect(layer.style).toMatchObject(red);
});
