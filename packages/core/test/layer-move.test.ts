import { expect, it, vi } from 'vitest';
import { createGISApp } from '../src/index.js';
import { createFakeLayerDefinition, createFakeMapPlugin, FakeMapAdapter } from './fake-map.js';

function makeHandle() {
  return { setVisible() {}, setZIndex: vi.fn<(value: number) => void>(), dispose() {} };
}

async function setup() {
  const adapter = new FakeMapAdapter();
  const handles = new Map<string, ReturnType<typeof makeHandle>>();
  const app = createGISApp().use(
    createFakeMapPlugin(adapter, {
      test: createFakeLayerDefinition(({ id }) => {
        const handle = makeHandle();
        handles.set(id, handle);
        return handle;
      }),
    })
  );
  await app.init({
    layers: [
      {
        id: 'left',
        type: 'GROUP',
        children: [
          { id: 'first', type: 'test' },
          { id: 'second', type: 'test' },
        ],
      },
      { id: 'right', type: 'GROUP', children: [{ id: 'third', type: 'test' }] },
      { id: 'empty', type: 'GROUP', zIndex: 20, children: [{ id: 'temporary', type: 'test' }] },
    ],
  });
  await app.layers.remove('temporary');
  return { app, adapter, handles };
}

it('moves siblings in back-to-front order and keeps group descendants contiguous', async () => {
  const { app, adapter, handles } = await setup();
  const events = vi.fn();
  app.layers.subscribe(events);
  try {
    app.layers.move('left', { targetId: 'right', position: 'after' });
    expect(adapter.handles).toEqual(['third', 'first', 'second'].map((id) => handles.get(id)));
    app.layers.move('second', { targetId: 'first', position: 'before' });
    expect(adapter.handles).toEqual(['third', 'second', 'first'].map((id) => handles.get(id)));
    app.layers.move('empty', { targetId: 'right', position: 'before' });
    expect(app.layers.getTree().map(({ id }) => id)).toEqual(['empty', 'right', 'left']);
    expect(app.layers.getTree()[2]?.children.map(({ id }) => id)).toEqual(['second', 'first']);
    const finalRevision = app.context.state.snapshot().revision;
    expect(events.mock.calls).toEqual(
      Array.from({ length: 3 }, (_, index) => [
        { type: 'order', revision: finalRevision - 2 + index },
      ])
    );
  } finally {
    await app.dispose();
  }
});

it('preserves the legacy flat order and normalizes it when executing a sibling move', async () => {
  const { app, adapter, handles } = await setup();
  try {
    app.layers.setOrder(['first', 'third', 'second', 'left', 'right', 'empty']);
    expect(adapter.handles).toEqual(['first', 'third', 'second'].map((id) => handles.get(id)));
    app.layers.move('right', { targetId: 'left', position: 'after' });
    expect(adapter.handles).toEqual(['first', 'second', 'third'].map((id) => handles.get(id)));
  } finally {
    await app.dispose();
  }
});

it('rejects moving across parents and restores the engine when applying a move fails', async () => {
  const { app, adapter, handles } = await setup();
  const tree = app.layers.getTree();
  const order = [...adapter.handles];
  const events = vi.fn();
  app.layers.subscribe(events);
  try {
    expect(() => app.layers.move('first', { targetId: 'third', position: 'before' })).toThrow(
      expect.objectContaining({ code: 'CONFIG_INVALID', stage: 'layer-order' })
    );
    const failure = new Error('injected zIndex failure');
    handles.get('first')!.setZIndex.mockImplementationOnce(() => {
      throw failure;
    });
    expect(() => app.layers.move('left', { targetId: 'right', position: 'after' })).toThrow(
      failure
    );
    expect(adapter.handles).toEqual(order);
    expect(app.layers.getTree()).toEqual(tree);
    expect(events).not.toHaveBeenCalled();
  } finally {
    await app.dispose();
  }
});
