import { expect, it, vi } from 'vitest';
import { createGISApp } from '../src/index.js';
import { createFakeLayerDefinition, createFakeMapPlugin } from './fake-map.js';

async function setup(
  failure?: Error,
  legacy = false,
  rollbackFailure?: Error,
  metadataFailure?: { cause: Error; reads: number }
) {
  const writes: [string, number][] = [];
  let metadataFailuresRemaining = 0;
  const app = createGISApp().use(
    createFakeMapPlugin(undefined, {
      test: createFakeLayerDefinition(({ id }) => {
        let opacity = id === 'first' ? 0.2 : 0.8;
        return {
          setVisible() {},
          setZIndex() {},
          dispose() {},
          getMetadata: () => {
            if (metadataFailure && metadataFailuresRemaining > 0) {
              metadataFailuresRemaining--;
              throw metadataFailure.cause;
            }
            return { opacity };
          },
          ...(legacy && id === 'second'
            ? {
                update(patch) {
                  opacity = Number(patch.options?.opacity);
                },
              }
            : {
                capabilities: {
                  opacity: {
                    getOpacity: () => opacity,
                    setOpacity(value: number) {
                      opacity = value;
                      writes.push([id, value]);
                      if (id === 'second' && value === 0.4 && metadataFailure) {
                        metadataFailuresRemaining = metadataFailure.reads;
                      }
                      if (id === 'second' && value === 0.4 && failure) throw failure;
                      if (id === 'second' && value === 0.8 && rollbackFailure) {
                        throw rollbackFailure;
                      }
                      return undefined;
                    },
                  },
                },
              }),
        };
      }),
    })
  );
  await app.init({
    layers: [
      {
        id: 'group',
        type: 'GROUP',
        children: [
          { id: 'first', type: 'test' },
          { id: 'second', type: 'test' },
        ],
      },
    ],
  });
  return { app, writes };
}

it.each([
  { reads: 1, versionsAfterRetry: [1, 1] },
  { reads: 2, versionsAfterRetry: [] },
])(
  'reports $reads snapshot errors separately from a committed opacity update',
  async ({ reads, versionsAfterRetry }) => {
    const failure = new Error('metadata read failed');
    const { app } = await setup(undefined, false, undefined, { cause: failure, reads });
    const reported = vi.fn();
    app.events.on('app:error', reported);
    const versions: number[] = [];
    app.layers.subscribe(({ id }) => {
      versions.push(app.context.state.snapshot().layers.find((layer) => layer.id === id)!.version);
    });
    try {
      await expect(app.layers.setOpacity('group', 0.4)).resolves.toBeUndefined();
      expect(app.layers.getOpacity('group')).toBe(0.4);
      expect(app.layers.get('first')?.version).toBe(1);
      expect(versions).toEqual(versionsAfterRetry);
      expect(reported).toHaveBeenCalledExactlyOnceWith({
        error: expect.objectContaining({ cause: failure, stage: 'layer-opacity-projection' }),
      });
    } finally {
      await app.dispose();
    }
  }
);

it('preserves an engine error even if projecting the rolled-back state also fails', async () => {
  const failure = new Error('opacity setter failed');
  const projectionFailure = new Error('metadata read failed');
  const { app } = await setup(failure, false, undefined, { cause: projectionFailure, reads: 2 });
  const events = vi.fn();
  app.layers.subscribe(events);
  try {
    await expect(app.layers.setOpacity('group', 0.4)).rejects.toBe(failure);
    expect(app.layers.getOpacity('group')).toBeNull();
    expect(app.layers.get('first')?.version).toBe(0);
    expect(events).not.toHaveBeenCalled();
  } finally {
    await app.dispose();
  }
});

it('commits all leaf versions together and publishes one coherent snapshot', async () => {
  const { app, writes } = await setup();
  const states: number[][] = [];
  const events = vi.fn();
  app.layers.subscribe(events);
  app.context.state.subscribe(({ layers }) => {
    states.push(layers.filter(({ type }) => type === 'test').map(({ version }) => version));
  });
  try {
    expect(app.layers.getOpacity('group')).toBeNull();
    const pending = app.layers.update('first', { title: 'queued' });
    await expect(app.layers.setOpacity('group', 0.4)).rejects.toMatchObject({
      detail: { reason: 'busy', layerId: 'first' },
    });
    expect(writes).toEqual([]);
    await pending;
    states.length = 0;
    events.mockClear();
    await app.layers.setOpacity('group', 0.4);
    expect(writes).toEqual([
      ['first', 0.4],
      ['second', 0.4],
    ]);
    expect(states).toEqual([[2, 1]]);
    const revision = app.context.state.snapshot().revision;
    expect(events.mock.calls).toEqual([
      [{ type: 'update', id: 'first', revision }],
      [{ type: 'update', id: 'second', revision }],
    ]);
    expect(app.layers.getOpacity('group')).toBe(0.4);
  } finally {
    await app.dispose();
  }
});

it('reports compensation failures and continues restoring other leaves', async () => {
  const failure = new Error('opacity write failed');
  const cleanupFailure = new Error('opacity restore failed');
  const { app, writes } = await setup(failure, false, cleanupFailure);
  try {
    await expect(app.layers.setOpacity('group', 0.4)).rejects.toMatchObject({
      cause: failure,
      cleanupErrors: [cleanupFailure],
    });
    expect(writes.at(-1)).toEqual(['first', 0.2]);
    expect(app.layers.get('first')?.version).toBe(0);
  } finally {
    await app.dispose();
  }
});

it('restores attempted writes without publishing when a leaf setter fails', async () => {
  const failure = new Error('opacity write failed');
  const { app, writes } = await setup(failure);
  const events = vi.fn();
  const stateChanged = vi.fn();
  app.layers.subscribe(events);
  app.context.state.subscribe(stateChanged);
  try {
    await expect(app.layers.setOpacity('group', 0.4)).rejects.toBe(failure);
    expect(writes).toEqual([
      ['first', 0.4],
      ['second', 0.4],
      ['second', 0.8],
      ['first', 0.2],
    ]);
    expect(app.layers.getOpacity('group')).toBeNull();
    expect(app.layers.get('first')?.version).toBe(0);
    expect(app.layers.get('second')?.version).toBe(0);
    expect(events).not.toHaveBeenCalled();
    expect(stateChanged).not.toHaveBeenCalled();
  } finally {
    await app.dispose();
  }
});

it('preflights unsupported descendants and preserves individual legacy updates', async () => {
  const { app, writes } = await setup(undefined, true);
  try {
    expect(app.layers.getOpacity('group')).toBeUndefined();
    await expect(app.layers.setOpacity('group', 0.4)).rejects.toMatchObject({
      detail: { layerId: 'second', reason: 'unsupported' },
    });
    expect(writes).toEqual([]);
    await app.layers.setOpacity('second', 0.4);
    expect(app.layers.getOpacity('second')).toBe(0.4);
  } finally {
    await app.dispose();
  }
});
