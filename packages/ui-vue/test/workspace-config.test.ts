import { createGISApp } from '@gis-kit/gis-core';
import { flushPromises } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createFakeLayerDefinition, createFakeMapPlugin } from '../../core/test/fake-map.js';
import {
  captureWorkspaceConfig,
  loadWorkspaceConfig,
  stageWorkspaceImport,
} from '../src/workspace-config.js';
import { createVueUI } from '../src/vue-ui.js';

const createApp = () =>
  createGISApp().use(createFakeMapPlugin(undefined, { test: createFakeLayerDefinition() }));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it.each(['initial-config-only', 'runtime-scene'] as const)(
  'ignores transient tool branches while saving business layer changes in %s',
  async (mode) => {
    const key = 'ui-workspace-transient-' + mode;
    const app = createApp().use(
      createVueUI({ workspaceStorageKey: key, workspaceConfig: { mode } })
    );
    const capture =
      mode === 'runtime-scene' ? vi.spyOn(app, 'exportScene') : vi.spyOn(app, 'config', 'get');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    try {
      await app.init({ layers: [{ id: 'business', type: 'test' }] });
      capture.mockClear();
      vi.useFakeTimers();
      app.map.getView().setCenter([3, 5]);
      await app.layers.add(
        { id: 'temporary', type: 'GROUP', children: [{ id: 'tool-layer', type: 'test' }] },
        { transient: true }
      );
      vi.advanceTimersByTime(250);
      expect(capture.mock.calls).toHaveLength(0);
      await app.layers.addChild('temporary', { id: 'later-tool-layer', type: 'test' });
      app.layers.setVisibility('later-tool-layer', false);
      vi.advanceTimersByTime(250);
      expect(capture.mock.calls).toHaveLength(0);
      expect(write).not.toHaveBeenCalled();
      await app.layers.update('business', { title: 'Persisted' });
      vi.advanceTimersByTime(250);
      expect(capture).toHaveBeenCalledOnce();
      expect(write).toHaveBeenCalledOnce();
      expect(JSON.parse(localStorage.getItem(key)!).layers).toEqual([
        expect.objectContaining({ id: 'business', title: 'Persisted' }),
      ]);
      await app.layers.remove('temporary');
      await app.dispose();
      expect(capture).toHaveBeenCalledOnce();
      expect(write).toHaveBeenCalledOnce();
    } finally {
      await app.dispose();
      capture.mockRestore();
      write.mockRestore();
      vi.useRealTimers();
      localStorage.removeItem(key);
    }
  }
);

it('coalesces complete captures and writes only changed workspaces', async () => {
  const key = 'ui-workspace-coalesced';
  const options = { mode: 'runtime-scene' } as const;
  const app = createApp().use(createVueUI({ workspaceStorageKey: key, workspaceConfig: options }));
  const capture = vi.spyOn(app, 'exportScene');
  const write = vi.spyOn(Storage.prototype, 'setItem');
  try {
    await app.init({ layers: [{ id: 'layer', type: 'test', title: 'Initial' }] });
    expect(capture).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
    capture.mockClear();
    vi.useFakeTimers();
    const layer = app.layers.get('layer')!;
    for (let index = 0; index < 100; index++) await layer.update({ title: `Title ${index}` });
    vi.advanceTimersByTime(249);
    expect(capture.mock.calls).toHaveLength(0);
    expect(write).not.toHaveBeenCalled();
    expect(captureWorkspaceConfig(app, options).layers?.[0].title).toBe('Title 99');
    capture.mockClear();
    vi.advanceTimersByTime(1);
    expect(capture).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
    const saved = localStorage.getItem(key);
    expect(JSON.parse(saved!).layers[0].title).toBe('Title 99');
    await layer.update({ title: 'Temporary' });
    await layer.update({ title: 'Title 99' });
    vi.advanceTimersByTime(250);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledOnce();
    app.map.getView().setCenter([2, 3]);
    vi.advanceTimersByTime(250);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(key)).toBe(saved);
  } finally {
    await app.dispose();
    capture.mockRestore();
    write.mockRestore();
    vi.useRealTimers();
    localStorage.removeItem(key);
  }
});

it.each(['initial-config-only', 'runtime-scene'] as const)(
  'flushes ready, mounted and unmounted changes in %s without late writes',
  async (mode) => {
    const key = 'ui-workspace-close-' + mode;
    const create = () =>
      createApp().use(createVueUI({ workspaceStorageKey: key, workspaceConfig: { mode } }));
    const first = create();
    const second = create();
    const host = document.body.appendChild(document.createElement('div'));
    const write = vi.spyOn(Storage.prototype, 'setItem');
    try {
      const config = { layers: [{ id: 'layer', type: 'test' }] };
      await first.init(config);
      vi.useFakeTimers();
      await first.layers.update('layer', { title: 'Ready' });
      const disposing = first.dispose();
      expect(first.dispose()).toBe(disposing);
      await disposing;
      expect(JSON.parse(localStorage.getItem(key)!).layers[0].title).toBe('Ready');
      await second.init(config);
      await second.mount(host);
      await second.layers.update('layer', { title: 'Mounted' });
      await second.unmount();
      expect(JSON.parse(localStorage.getItem(key)!).layers[0].title).toBe('Mounted');
      await second.layers.update('layer', { title: 'Unmounted' });
      await second.dispose();
      expect(JSON.parse(localStorage.getItem(key)!).layers[0].title).toBe('Unmounted');
      vi.advanceTimersByTime(500);
      expect(write).toHaveBeenCalledTimes(3);
    } finally {
      await Promise.all([first.dispose(), second.dispose()]);
      write.mockRestore();
      vi.useRealTimers();
      localStorage.removeItem(key);
      host.remove();
    }
  }
);

it.each(['initial-config-only', 'runtime-scene'] as const)(
  'saves the latest state when an earlier observer disposes in %s',
  async (mode) => {
    const key = 'ui-workspace-observer-' + mode;
    const app = createApp().use(
      createVueUI({ workspaceStorageKey: key, workspaceConfig: { mode } })
    );
    let disposing: Promise<void> | undefined;
    const unsubscribe = app.context.state.subscribe((snapshot) => {
      if (snapshot.layers.some((layer) => layer.id === 'layer' && layer.ownVisible === false)) {
        disposing ??= app.dispose();
      }
    });
    const write = vi.spyOn(Storage.prototype, 'setItem');
    try {
      await app.init({ layers: [{ id: 'layer', type: 'test' }] });
      app.layers.setVisibility('layer', false);
      expect(disposing).toBeDefined();
      await disposing;
      expect(JSON.parse(localStorage.getItem(key)!).layers[0].visible).toBe(false);
      expect(write).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
      write.mockRestore();
      await app.dispose();
      localStorage.removeItem(key);
    }
  }
);

it.each(['timer', 'dispose'] as const)(
  'retains the last save when %s meets a busy update',
  async (trigger) => {
    const key = 'ui-workspace-busy-' + trigger;
    const started = deferred();
    const finish = deferred();
    const app = createGISApp()
      .use(
        createFakeMapPlugin(undefined, {
          test: createFakeLayerDefinition(() => ({
            setVisible() {},
            setZIndex() {},
            dispose() {},
            async update() {
              started.resolve();
              await finish.promise;
            },
          })),
        })
      )
      .use(createVueUI({ workspaceStorageKey: key, workspaceConfig: { mode: 'runtime-scene' } }));
    const errors = vi.fn();
    let update: Promise<void> | undefined;
    app.events.on('app:error', errors);
    try {
      await app.init({ layers: [{ id: 'layer', type: 'test' }] });
      vi.useFakeTimers();
      app.layers.setVisibility('layer', false);
      vi.advanceTimersByTime(250);
      const saved = localStorage.getItem(key);
      expect(saved).not.toBeNull();
      app.layers.setVisibility('layer', true);
      update = app.layers.update('layer', { visible: false, title: 'Committed' });
      await started.promise;
      const disposing = trigger === 'dispose' ? app.dispose() : undefined;
      if (!disposing) vi.advanceTimersByTime(250);
      expect(localStorage.getItem(key)).toBe(saved);
      expect(errors).toHaveBeenCalledExactlyOnceWith({
        error: expect.objectContaining({
          cause: expect.objectContaining({
            detail: expect.objectContaining({ reason: 'busy' }),
          }),
        }),
      });
      vi.advanceTimersByTime(500);
      expect(errors).toHaveBeenCalledOnce();
      finish.resolve();
      if (disposing) {
        await expect(update).rejects.toMatchObject({ code: 'APP_DISPOSED' });
        await disposing;
        expect(localStorage.getItem(key)).toBe(saved);
      } else {
        await update;
        vi.advanceTimersByTime(250);
        expect(JSON.parse(localStorage.getItem(key)!).layers[0]).toMatchObject({
          visible: false,
          title: 'Committed',
        });
      }
    } finally {
      finish.resolve();
      await update?.catch(() => undefined);
      await app.dispose();
      vi.useRealTimers();
      localStorage.removeItem(key);
    }
  }
);

it.each(['capture', 'serialization'] as const)(
  'keeps the last valid workspace after a %s failure and retries on a later change',
  async (stage) => {
    const key = 'ui-workspace-failure-' + stage;
    const app = createApp().use(
      createVueUI({ workspaceStorageKey: key, workspaceConfig: { mode: 'runtime-scene' } })
    );
    const capture = vi.spyOn(app, 'exportScene');
    const errors = vi.fn();
    const cause = new Error(`Injected ${stage} failure`);
    app.events.on('app:error', errors);
    const fail = () => {
      throw cause;
    };
    try {
      await app.init({ layers: [{ id: 'layer', type: 'test' }] });
      vi.useFakeTimers();
      await app.layers.update('layer', { title: 'Valid' });
      vi.advanceTimersByTime(250);
      const saved = localStorage.getItem(key);
      if (stage === 'capture') {
        capture.mockImplementationOnce(fail);
      } else {
        const invalidScene = { ...app.exportScene(), toJSON: fail };
        capture.mockReturnValueOnce(invalidScene);
      }
      await app.layers.update('layer', { title: 'Failed' });
      vi.advanceTimersByTime(250);
      expect(errors).toHaveBeenCalledExactlyOnceWith({ error: expect.objectContaining({ cause }) });
      expect(localStorage.getItem(key)).toBe(saved);
      await app.layers.update('layer', { title: 'Recovered' });
      vi.advanceTimersByTime(250);
      expect(JSON.parse(localStorage.getItem(key)!).layers[0].title).toBe('Recovered');
    } finally {
      capture.mockRestore();
      await app.dispose();
      vi.useRealTimers();
      localStorage.removeItem(key);
    }
  }
);

it('restores configured layer settings through nested gates and excludes runtime-only branches', async () => {
  const app = createApp().use(createVueUI());
  const restored = createApp();
  const key = 'ui-workspace-roundtrip';
  try {
    await app.init({
      layers: [
        {
          id: 'group',
          type: 'GROUP',
          visible: false,
          children: [
            {
              id: 'nested',
              type: 'GROUP',
              children: [
                { id: 'enabled', type: 'test' },
                { id: 'disabled', type: 'test', visible: false },
                { id: 'removed', type: 'test', source: 'configured-source' },
              ],
            },
          ],
        },
      ],
    });
    await app.layers.update('enabled', { title: 'Updated', zIndex: 27 });
    await app.layers.remove('removed');
    await app.layers.addChild('nested', { id: 'removed', type: 'test', source: 'runtime-source' });
    await app.layers.addChild('nested', { id: 'temporary', type: 'test' });

    const exported = captureWorkspaceConfig(app);
    expect(exported.layers).toEqual([
      {
        id: 'group',
        type: 'GROUP',
        visible: false,
        children: [
          {
            id: 'nested',
            type: 'GROUP',
            visible: true,
            children: [
              { id: 'enabled', type: 'test', title: 'Updated', visible: true, zIndex: 27 },
              { id: 'disabled', type: 'test', visible: false, zIndex: 0 },
            ],
          },
        ],
      },
    ]);
    localStorage.setItem(key, JSON.stringify(exported));
    await restored.init(loadWorkspaceConfig(key, {}));
    expect(restored.layers.get('enabled')).toMatchObject({
      ownVisible: true,
      visible: false,
      zIndex: 27,
    });
    restored.layers.setVisibility('group', true);
    expect(restored.layers.get('enabled')?.visible).toBe(true);
    expect(restored.layers.get('disabled')?.visible).toBe(false);
    expect(restored.layers.get('removed')).toBeUndefined();
    expect(restored.layers.get('temporary')).toBeUndefined();
  } finally {
    localStorage.removeItem(key);
    await Promise.all([app.dispose(), restored.dispose()]);
  }
});

it('uses application defaults when saved workspace JSON is invalid', () => {
  const key = 'ui-workspace-invalid';
  const fallback = { ui: { locale: 'en' } } as const;
  try {
    localStorage.setItem(key, '{');
    expect(loadWorkspaceConfig(key, fallback)).toBe(fallback);
  } finally {
    localStorage.removeItem(key);
  }
});

it('saves runtime-scene changes and retains the last valid save when storage is full', async () => {
  const key = 'ui-workspace-scene';
  const app = createApp().use(
    createVueUI({ workspaceStorageKey: key, workspaceConfig: { mode: 'runtime-scene' } })
  );
  const restored = createApp();
  const errors = vi.fn();
  app.events.on('app:error', errors);
  try {
    await app.init({ layers: [{ id: 'configured', type: 'test' }] });
    vi.useFakeTimers();
    await app.layers.remove('configured');
    await app.layers.add({ id: 'configured', type: 'test', title: 'Replacement' });
    await app.layers.add({ id: 'new', type: 'test', source: { url: './new.json' } });
    expect(captureWorkspaceConfig(app).layers).toEqual([]);
    vi.advanceTimersByTime(250);
    const saved = localStorage.getItem(key);
    expect(saved).not.toBeNull();
    await restored.init(loadWorkspaceConfig(key, {}));
    expect(restored.layers.get('configured')?.title).toBe('Replacement');
    expect(restored.layers.has('new')).toBe(true);
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    try {
      await app.layers.add({ id: 'extra', type: 'test' });
      vi.advanceTimersByTime(250);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(key)).toBe(saved);
      expect(app.layers.has('extra')).toBe(true);
      await app.layers.update('extra', { title: 'Saved after retry' });
      vi.advanceTimersByTime(250);
      expect(JSON.parse(localStorage.getItem(key)!).layers).toContainEqual(
        expect.objectContaining({ id: 'extra', title: 'Saved after retry' })
      );
    } finally {
      storage.mockRestore();
    }
  } finally {
    await Promise.all([app.dispose(), restored.dispose()]);
    vi.useRealTimers();
    localStorage.removeItem(key);
  }
});

it('keeps the current workspace after malformed JSON, missing types and failed import preflight', async () => {
  const key = 'ui-workspace-bad-import';
  const prepare = vi.fn(async () => {
    throw new Error('Source failed');
  });
  const app = createApp().use(
    createVueUI({
      config: { locale: 'en' },
      workspaceStorageKey: key,
      prepareWorkspaceImport(config) {
        return config.title?.content === 'Unreachable' ? prepare() : config;
      },
    })
  );
  const host = document.createElement('div');
  document.body.append(host);
  const original = JSON.stringify({ layers: [{ id: 'existing', type: 'test' }] });
  localStorage.setItem(key, original);
  try {
    await app.init(loadWorkspaceConfig(key, {}));
    await app.mount(host);
    host.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!.click();
    await nextTick();
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    for (const content of [
      '{',
      '{"layers":[{"id":"unknown","type":"missing"}]}',
      '{"title":{"content":"Unreachable"}}',
    ]) {
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: [{ text: async () => content }],
      });
      input.dispatchEvent(new Event('change'));
      await flushPromises();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not import');
      expect(localStorage.getItem(key)).toBe(original);
      expect(app.status).toBe('mounted');
      expect(app.layers.has('existing')).toBe(true);
    }
    expect(prepare).toHaveBeenCalledOnce();
  } finally {
    await app.dispose();
    host.remove();
    localStorage.removeItem(key);
  }
});

it('keeps the saved workspace until an imported candidate actually mounts', async () => {
  const key = 'ui-workspace-staged-import';
  const oldConfig = { layers: [{ id: 'old', type: 'test' }] };
  const candidate = { layers: [{ id: 'new', type: 'test' }] };
  const failed = createGISApp()
    .use(
      createFakeMapPlugin(undefined, {
        test: {
          create() {
            throw new Error('Source failed during init');
          },
        },
      })
    )
    .use(createVueUI({ workspaceStorageKey: key }));
  const app = createApp().use(createVueUI({ workspaceStorageKey: key }));
  const abandoned = createApp().use(createVueUI({ workspaceStorageKey: key }));
  const host = document.createElement('div');
  document.body.append(host);
  localStorage.setItem(key, JSON.stringify(oldConfig));
  try {
    stageWorkspaceImport(key, candidate);
    await expect(failed.init(loadWorkspaceConfig(key, {}))).rejects.toThrow();
    expect(loadWorkspaceConfig(key, {})).toEqual(oldConfig);
    stageWorkspaceImport(key, candidate);
    await abandoned.init(loadWorkspaceConfig(key, {}));
    abandoned.layers.setVisibility('new', false);
    await abandoned.dispose();
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(oldConfig);
    stageWorkspaceImport(key, candidate);
    await app.init(loadWorkspaceConfig(key, {}));
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(oldConfig);
    await app.mount(host);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(candidate);
  } finally {
    await Promise.all([app.dispose(), failed.dispose(), abandoned.dispose()]);
    localStorage.removeItem(key);
    sessionStorage.removeItem(key + ':pending-import');
    host.remove();
  }
});

it('exports and restores every legend even when the layer has no active legend', async () => {
  const app = createApp();
  const restored = createApp();
  const key = 'ui-workspace-legends';
  try {
    const legends = [
      {
        id: 'kind',
        type: 'category',
        field: 'kind',
        items: [{ id: 'a', label: 'A', values: ['a'] }],
      },
      {
        id: 'other',
        type: 'category',
        title: 'Uniform',
        useLayerStyle: true,
        items: [{ id: 'uniform', label: 'Uniform' }],
      },
    ] as const;
    await app.init({
      layers: [
        { id: 'layer', type: 'test', legends, activeLegendId: 'kind', defaultLegendId: 'other' },
      ],
    });
    expect(captureWorkspaceConfig(app).layers?.[0]).toMatchObject({
      legends,
      activeLegendId: 'kind',
    });
    await app.layers.update('layer', { activeLegendId: null });
    const exported = captureWorkspaceConfig(app);
    expect(exported.layers?.[0]).toMatchObject({
      legends,
      activeLegendId: null,
      defaultLegendId: 'other',
    });
    expect(exported.layers?.[0]).not.toHaveProperty('legend');
    localStorage.setItem(key, JSON.stringify(exported));
    await restored.init(loadWorkspaceConfig(key, {}));
    const layer = restored.layers.get('layer')!;
    expect(layer.legends).toEqual(legends);
    expect(layer.legend?.title).toBe('Uniform');
    await layer.update({ activeLegendId: 'kind' });
    expect(layer.legend?.field).toBe('kind');
  } finally {
    localStorage.removeItem(key);
    await Promise.all([app.dispose(), restored.dispose()]);
  }
});

it.each(['initial-config-only', 'runtime-scene'] as const)(
  'round trips the current highlight without reviving cleared overrides in %s',
  async (mode) => {
    const create = () =>
      createGISApp().use(
        createFakeMapPlugin(undefined, {
          test: createFakeLayerDefinition(() => ({
            setVisible() {},
            setZIndex() {},
            dispose() {},
            commitUpdate() {},
            capabilities: {
              styling: { getStyle: () => undefined, highlight: ['strokeColor', 'strokeWidth'] },
            },
          })),
        })
      );
    const app = create();
    const restored = create();
    try {
      await app.init({
        layers: [{ id: 'roads', type: 'test', highlightStyle: { strokeColor: '#abc' } }],
      });
      await app.layers.update('roads', { highlightStyle: { strokeWidth: 5 } });
      const saved = captureWorkspaceConfig(app, { mode });
      await restored.init(saved);
      expect(restored.layers.get('roads')?.highlightStyle).toEqual({ strokeWidth: 5 });
      await restored.layers.update('roads', { highlightStyle: null });
      expect(captureWorkspaceConfig(restored, { mode }).layers?.[0]).not.toHaveProperty(
        'highlightStyle'
      );
    } finally {
      await restored.dispose();
      await app.dispose();
    }
  }
);
