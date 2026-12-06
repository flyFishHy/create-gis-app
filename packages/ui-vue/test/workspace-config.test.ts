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
