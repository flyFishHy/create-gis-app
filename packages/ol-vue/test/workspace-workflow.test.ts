import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core';
import { createOLAdapter, useOLMap } from '../../adapter-ol/src/index.js';
import { createVueUI, loadWorkspaceConfig } from '../../ui-vue/src/index.js';

const workspaceKey = 'test.workspace-workflow';
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => vi.unstubAllGlobals());

const config = parseGISAppConfig({
  ui: { layout: 'overlay-dashboard' },
  layers: [
    {
      id: 'sites',
      type: 'geojson',
      title: 'Sites',
      source: {
        type: 'inline',
        data: {
          type: 'FeatureCollection',
          features: [1, 2].map((value) => ({
            type: 'Feature',
            id: value,
            properties: {
              name: `Site ${value}`,
              kind: `kind-${value}`,
              observed_at: `2024-01-0${value}`,
            },
            geometry: { type: 'Point', coordinates: [value, value] },
          })),
        },
      },
      legend: {
        type: 'category',
        field: 'kind',
        items: [{ id: 'original', values: ['kind-1'], label: 'Original', color: '#111111' }],
      },
    },
  ],
});

it('clears only the legend filter on activation and rolls back a failed OL commit', async () => {
  const app = createGISApp().use(createOLAdapter({ tools: false }));
  await app.init(config);
  try {
    const layer = app.layers.get('sites')!;
    const olLayer = useOLMap(app)
      .getLayers()
      .getArray()
      .find((entry) => entry.get('gisLayerId') === 'sites')!;
    const [start, end] = layer.getTimeDimensions()[0]!.values as readonly [number, number];
    const timeFilter = { field: 'observed_at', start, end };
    layer.setTimeFilter(timeFilter);
    layer.setLegendFilter('original');
    const backup = { ...layer.legends[0]!, id: 'backup', title: 'Backup' };
    const fallback = {
      id: 'base',
      type: 'category',
      useLayerStyle: true,
      items: [{ id: 'base-symbol', label: 'Base symbol' }],
    } as const;
    const before = layer.version;
    const render = olLayer.getRevision();
    await layer.update({ legends: [...layer.legends, backup, fallback], defaultLegendId: 'base' });
    expect(olLayer.getRevision()).toBe(render);
    expect(layer.getLegendFilter()).toBe('original');
    vi.spyOn(olLayer, 'setZIndex').mockImplementationOnce(() => {
      throw new Error('OL write failed');
    });
    await expect(layer.update({ activeLegendId: 'backup', zIndex: 5 })).rejects.toThrow(
      'OL write failed'
    );
    expect(layer.version).toBe(before + 1);
    expect(layer.legend?.id).toBe('sites');
    expect(layer.getLegendFilter()).toBe('original');
    expect(layer.getTimeFilter()).toEqual(timeFilter);
    await layer.update({ activeLegendId: 'backup' });
    expect(layer.legend?.id).toBe('backup');
    expect(layer.getLegendFilter()).toBeUndefined();
    expect(layer.getTimeFilter()).toEqual(timeFilter);
    layer.setLegendFilter('original');
    await layer.update({ activeLegendId: null });
    expect(layer.legend?.id).toBe('base');
    expect(layer.supportsLegendFilter()).toBe(false);
    expect(layer.getLegendFilter()).toBeUndefined();
    expect(layer.getTimeFilter()).toEqual(timeFilter);
    await layer.update({ style: { fillColor: '#885522' } });
    expect(layer.legend?.items?.[0]?.color).toBe('#885522');
    expect(layer.legends).toHaveLength(3);
  } finally {
    await app.dispose();
  }
});

it('preserves range, legend drafts and reset baseline while switching layouts and invalidates stale results', async () => {
  const app = createGISApp()
    .use(createOLAdapter())
    .use(createVueUI({ workspaceStorageKey: workspaceKey }));
  const target = document.createElement('div');
  document.body.append(target);
  const button = (label: string) =>
    target.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  try {
    await app.init(config);
    const layer = app.layers.get('sites')!;
    const [start, end] = layer.getTimeDimensions()[0]!.values as readonly [number, number];
    layer.setTimeFilter({ field: 'observed_at', start, end });
    await app.mount(target);
    await nextTick();
    expect(layer.getTimeFilter()).toEqual({ field: 'observed_at', start, end });

    target.querySelector<HTMLButtonElement>('.gis-ui-legend-rule')!.click();
    await nextTick();
    expect(layer.getLegendFilter()).toBe('original');
    target.querySelector<HTMLButtonElement>('.gis-ui-legend-rule')!.click();

    const input = target.querySelector<HTMLInputElement>('.gis-ui-search-form input')!;
    input.value = 'site';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    target
      .querySelector('.gis-ui-search-form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(target.querySelector('.gis-ui-search-results')?.textContent).toContain('Site 2');
    const picker = target.querySelector<HTMLButtonElement>('.gis-ui-time-picker-trigger')!;
    picker.click();
    await nextTick();
    const today = [
      ...target.querySelectorAll<HTMLButtonElement>('.gis-ui-time-picker-shortcuts button'),
    ].find((control) => control.textContent === '今天')!;
    today.click();
    await nextTick();
    target.querySelector<HTMLButtonElement>('.gis-ui-time-picker-apply')!.click();
    await nextTick();
    expect(layer.getTimeFilter()).toEqual({ field: 'observed_at', start, end });
    expect(app.context.state.snapshot().extensions['vue-ui']).toMatchObject({
      timeSelection: { mode: 'single', granularity: 'day' },
    });
    expect(picker.textContent).toMatch(/\d{4}-\d{2}-\d{2}/);
    layer.setTimeFilter({ field: 'observed_at', start, end: start });
    await nextTick();
    input.dispatchEvent(new FocusEvent('focus'));
    await nextTick();
    expect(target.querySelector('.gis-ui-search-results')).toBeNull();
    expect(await app.search.search({ keyword: 'site' })).toMatchObject([{ title: 'Site 1' }]);
    layer.setTimeFilter(undefined);
    await nextTick();

    const changedLegend = {
      ...config.layers![0]!.legend!,
      items: [{ id: 'edited', values: ['kind-2'], label: 'Changed', color: '#222222' }],
    };
    await app.layers.update('sites', { legend: changedLegend, options: { opacity: 0.55 } });
    await nextTick();
    target.querySelector<HTMLButtonElement>('.gis-ui-legend-edit')!.click();
    await nextTick();
    target.querySelector<HTMLButtonElement>('.gis-ui-legend-rule-tag')!.click();
    await nextTick();
    const draft = target.querySelector<HTMLInputElement>('input[name="itemLabel-0"]')!;
    draft.value = 'Unsaved label';
    draft.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    target
      .querySelector<HTMLButtonElement>('.gis-ui-legend-rule-popover button:last-child')!
      .click();
    button('停靠').click();
    await nextTick();
    expect(target.querySelector('.gis-ui-layout--docked')).not.toBeNull();
    expect(target.querySelector('.gis-ui-legend-quick-editor')?.textContent).toContain(
      'Unsaved label'
    );
    expect(target.querySelector('.gis-ui-time-picker-trigger')).toBe(picker);
    expect(layer.getTimeFilter()).toBeUndefined();
    await vi.waitFor(() =>
      expect(loadWorkspaceConfig(workspaceKey, config)).toMatchObject({
        ui: { layout: 'docked-dashboard' },
        layers: [
          {
            legends: [{ items: [{ label: 'Changed' }] }],
            options: { opacity: 0.55 },
          },
        ],
      })
    );
    target
      .querySelector<HTMLButtonElement>('.gis-ui-layer-editor button[aria-label="关闭"]')!
      .click();
    await nextTick();
    button('重置 Sites').click();
    await flushPromises();
    expect(layer.legend?.items?.[0]?.label).toBe('Original');
    target.querySelector<HTMLButtonElement>('.gis-ui-legend-edit')!.click();
    await nextTick();
    expect(target.querySelector('input[name="legendTitle"]')).toBeNull();
    target.querySelector<HTMLButtonElement>('.gis-ui-legend-rule-tag')!.click();
    await nextTick();
    const quickLabel = target.querySelector<HTMLInputElement>('input[name="itemLabel-0"]')!;
    quickLabel.value = 'Quick label';
    quickLabel.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    target.querySelector<HTMLButtonElement>('.gis-ui-legend-style-settings')!.click();
    await nextTick();
    const styleDialog = target.querySelector('dialog[open]')!;
    const clickStyleControl = async (label: string) => {
      const control = [...styleDialog.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) =>
          button.getAttribute('aria-label') === label || button.textContent?.trim() === label
      )!;
      control.click();
      await nextTick();
    };
    await clickStyleControl('渲染与图例');
    styleDialog.querySelector<HTMLButtonElement>('tbody button:not([role="switch"])')!.click();
    await nextTick();
    expect(styleDialog.querySelector<HTMLInputElement>('input[name="itemLabel-0"]')!.value).toBe(
      'Quick label'
    );
    const schemeTitle = styleDialog.querySelector<HTMLInputElement>('input[name="legendTitle"]')!;
    schemeTitle.value = 'Site classes';
    schemeTitle.dispatchEvent(new Event('input', { bubbles: true }));
    const generate = [
      ...styleDialog.querySelectorAll<HTMLButtonElement>('.gis-ui-legend-editor button'),
    ].find((control) => control.textContent?.trim() === '自动生成')!;
    generate.click();
    await nextTick();
    expect(styleDialog.querySelectorAll('input[name^="itemLabel-"]')).toHaveLength(2);
    expect(layer.legend?.items).toHaveLength(1);
    styleDialog
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(layer.legend?.title).toBe('Site classes');
    expect(layer.legend?.items?.map((item) => item.values)).toEqual([['kind-1'], ['kind-2']]);
  } finally {
    await app.dispose();
    target.remove();
    localStorage.removeItem(workspaceKey);
  }
});
