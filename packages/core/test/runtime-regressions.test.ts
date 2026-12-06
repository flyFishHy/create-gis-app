import { expect, it, vi } from 'vitest';
import { createGISApp } from '../src/index.js';
import { createFakeLayerDefinition, createFakeMapPlugin, FakeMapAdapter } from './fake-map.js';

it('notifies before shutdown once, with committed state and a reentrant disposal promise', async () => {
  const app = createGISApp({ id: 'pre-dispose' }).use(
    createFakeMapPlugin(undefined, { test: createFakeLayerDefinition() })
  );
  await app.init({ layers: [{ type: 'test', id: 'layer' }] });
  const errors = vi.fn();
  const failure = new Error('Listener failed');
  const called = vi.fn();
  let reentrant: Promise<void> | undefined;
  const states: unknown[] = [];
  app.events.on('app:error', errors);
  app.events.on('app:before-dispose', () => {
    reentrant = app.dispose();
    states.push(app.status, app.exportScene().layers?.[0].id);
    throw failure;
  });
  app.events.on('app:before-dispose', called);
  const disposing = app.dispose();
  expect(reentrant).toBe(disposing);
  expect(app.dispose()).toBe(disposing);
  expect(states).toEqual(['ready', 'layer']);
  expect(called).toHaveBeenCalledExactlyOnceWith({ appId: 'pre-dispose' });
  expect(errors).toHaveBeenCalledExactlyOnceWith({
    error: expect.objectContaining({ cause: failure, stage: 'event-listener' }),
  });
  await disposing;
  expect(app.status).toBe('disposed');
});

it('rejects ordering a disposing layer before touching the engine', async () => {
  const adapter = new FakeMapAdapter();
  let release!: () => void;
  let detached!: () => void;
  const beforeRelease = new Promise<void>((resolve) => {
    release = resolve;
  });
  const disposing = new Promise<void>((resolve) => {
    detached = resolve;
  });
  const app = createGISApp().use(
    createFakeMapPlugin(adapter, {
      test: createFakeLayerDefinition(({ id }) => ({
        setVisible() {},
        setZIndex() {},
        async dispose() {
          if (id === 'removing') {
            detached();
            await beforeRelease;
          }
        },
      })),
    })
  );
  await app.init({
    layers: [
      { id: 'removing', type: 'test' },
      { id: 'remaining', type: 'test' },
    ],
  });
  const removal = app.layers.remove('removing');
  const setOrder = vi.spyOn(adapter, 'setLayerOrder');
  try {
    await disposing;
    expect(() => app.layers.setOrder(['remaining', 'removing'])).toThrow(
      expect.objectContaining({
        code: 'APP_INVALID_STATE',
        stage: 'layer-order',
        detail: { layerId: 'removing', reason: 'busy' },
      })
    );
    expect(setOrder).not.toHaveBeenCalled();
    expect(adapter.handles).toHaveLength(1);
    release();
    await removal;
    app.layers.setOrder(['remaining']);
    expect(setOrder).toHaveBeenCalledOnce();
  } finally {
    release();
    await removal;
    await app.dispose();
  }
});

it('keeps services available after UI mount and unmount', async () => {
  const app = createGISApp();
  app.use(createFakeMapPlugin(undefined, { test: createFakeLayerDefinition() }));
  app.use({
    name: 'ui',
    install(a, _, scope) {
      a.registerUIAdapter({ mount() {}, unmount() {}, dispose() {} }, scope);
      a.registerTool('draw', { id: 'draw', activate() {} }, scope);
    },
  });
  await app.init({});
  try {
    await app.mount(document.createElement('div'));
    await app.layers.add({ id: 'mounted', type: 'test' });
    await app.data.load({ type: 'inline', data: {} });
    await app.interactions.activateTool('draw');
    await app.unmount();
    await app.layers.add({ id: 'unmounted', type: 'test' });
    expect(app.layers.list()).toHaveLength(2);
  } finally {
    await app.dispose();
  }
});

it('reserves pending ids, synchronizes ordering, and isolates observer failures', async () => {
  const app = createGISApp();
  const adapter = new FakeMapAdapter();
  app.use(
    createFakeMapPlugin(adapter, {
      test: {
        async create() {
          await Promise.resolve();
          return { setVisible() {}, setZIndex() {}, dispose() {} };
        },
      },
    })
  );
  await app.init({});
  try {
    const results = await Promise.allSettled([
      app.layers.add({ id: 'a', type: 'test' }),
      app.layers.add({ id: 'a', type: 'test' }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(adapter.handles).toHaveLength(1);
    app.events.on('layer:added', () => {
      throw new Error('consumer');
    });
    await app.layers.add({ id: 'b', type: 'test' });
    app.layers.setOrder(['b', 'a']);
    expect(app.layers.list().map((l) => l.id)).toEqual(['b', 'a']);
    expect(adapter.handles).toHaveLength(2);
  } finally {
    await app.dispose();
  }
});

it('updates group metadata after child removal and cleans parent idempotently', async () => {
  const app = createGISApp();
  app.use(createFakeMapPlugin(undefined, { test: createFakeLayerDefinition() }));
  await app.init({});
  await app.layers.add({ id: 'g', type: 'GROUP', children: [{ id: 'c', type: 'test' }] });
  await app.layers.remove('c');
  expect(app.layers.get('g')!.getMetadata().childIds).toEqual([]);
  await app.layers.remove('g');
  expect(app.layers.list()).toEqual([]);
  await app.dispose();
});

it('restores the committed engine order when a setter interrupts reordering', async () => {
  const adapter = new FakeMapAdapter();
  const writes = new Map<string, number>();
  const failure = new Error('injected zIndex setter failure');
  const app = createGISApp().use(
    createFakeMapPlugin(adapter, {
      test: createFakeLayerDefinition(({ id }) => ({
        setVisible() {},
        setZIndex(value) {
          writes.set(id, value);
        },
        dispose() {},
      })),
    })
  );
  const previous = ['first', 'second', 'third'];
  await app.init({ layers: previous.map((id) => ({ id, type: 'test' })) });
  try {
    app.layers.setOrder(previous);
    const handles = [...adapter.handles];
    const second = handles[1]!;
    const setZIndex = second.setZIndex.bind(second);
    vi.spyOn(second, 'setZIndex').mockImplementationOnce((value) => {
      setZIndex(value);
      throw failure;
    });
    const events = vi.fn();
    app.layers.subscribe(events);
    expect(() => app.layers.setOrder([...previous].reverse())).toThrow(failure);
    expect(app.layers.list().map(({ id }) => id)).toEqual(previous);
    expect(events).not.toHaveBeenCalled();
    expect(adapter.handles).toEqual(handles);
    expect(previous.map((id) => writes.get(id))).toEqual([0, 1, 2]);
    app.layers.setOrder([...previous].reverse());
    expect(adapter.handles).toEqual([...handles].reverse());
    expect(events).toHaveBeenCalledExactlyOnceWith({
      type: 'order',
      revision: app.context.state.snapshot().revision,
    });
  } finally {
    await app.dispose();
  }
});

it.each([1, 2])(
  'keeps the layer commit when metadata fails on %i projection reads',
  async (reads) => {
    const injected = new Error('metadata projection failed');
    const adapter = new FakeMapAdapter();
    let failures = 0;
    let engineTitle: string | undefined;
    const app = createGISApp().use(
      createFakeMapPlugin(adapter, {
        test: createFakeLayerDefinition(() => ({
          setVisible() {},
          setZIndex() {},
          dispose() {},
          commitUpdate(patch) {
            engineTitle = patch.title;
            failures = reads;
            return undefined;
          },
          getMetadata() {
            if (failures > 0) {
              failures--;
              throw injected;
            }
            return {};
          },
        })),
      })
    );
    await app.init({ layers: [{ id: 'layer', type: 'test', title: 'Before' }] });
    const layer = app.layers.get('layer');
    if (!layer) throw new Error('Expected the created layer');
    const old = app.context.state.snapshot();
    const events = vi.fn(() => app.context.state.snapshot().layers[0]?.version);
    const diagnostic = vi.fn();
    app.layers.subscribe(events);
    app.events.on('app:error', diagnostic);
    try {
      await expect(layer.update({ title: 'After' })).resolves.toBeUndefined();
      expect(engineTitle).toBe('After');
      expect(layer.title).toBe('After');
      expect(layer.version).toBe(1);
      expect(diagnostic).toHaveBeenCalledExactlyOnceWith({
        error: expect.objectContaining({ cause: injected, stage: 'layer-projection' }),
      });
      if (reads === 2) {
        expect(events).not.toHaveBeenCalled();
        expect(app.context.state.snapshot()).toBe(old);
        app.registerStateSlice(
          'projection-recovery',
          { snapshot: () => true, subscribe: () => () => {} },
          app.context.resources
        );
      } else {
        expect(events.mock.results[0]?.value).toBe(1);
      }
      expect(app.context.state.snapshot().layers[0]?.title).toBe('After');
    } finally {
      await app.dispose();
    }
  }
);

it('keeps an attached layer when its initial snapshot projection fails twice', async () => {
  const adapter = new FakeMapAdapter();
  let failures = 0;
  const app = createGISApp().use(
    createFakeMapPlugin(adapter, {
      test: createFakeLayerDefinition(() => ({
        setVisible() {},
        setZIndex() {},
        dispose() {},
        getMetadata() {
          if (failures > 0) {
            failures--;
            throw new Error('metadata projection failed');
          }
          return {};
        },
      })),
    })
  );
  await app.init({});
  const original = adapter.addLayer.bind(adapter);
  vi.spyOn(adapter, 'addLayer').mockImplementationOnce((handle) => {
    original(handle);
    failures = 2;
  });
  const added = vi.fn();
  app.events.on('layer:added', added);
  try {
    const layer = await app.layers.add({ id: 'layer', type: 'test' });
    expect(app.layers.get(layer.id)).toBe(layer);
    expect(adapter.handles).toHaveLength(1);
    expect(app.context.state.snapshot().layers).toEqual([]);
    expect(added).not.toHaveBeenCalled();
    await app.layers.remove(layer.id);
    expect(adapter.handles).toEqual([]);
  } finally {
    await app.dispose();
  }
});
