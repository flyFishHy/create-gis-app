import { pickColor } from '../../ui-vue/test/pick-color.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { createGISApp } from '@gis-kit/gis-core';
import { createOLAdapter, useOLMap } from '../../adapter-ol/src/index.js';
import { createVueUI } from '../../ui-vue/src/vue-ui.js';
import VectorLayer from 'ol/layer/Vector.js';
import CircleStyle from 'ol/style/Circle.js';
import Style from 'ol/style/Style.js';

beforeEach(() =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
);
afterEach(() => vi.unstubAllGlobals());
const point = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [10, 20] } },
  ],
};
const source = { type: 'inline' as const, data: point };
const legend = {
  type: 'category' as const,
  useLayerStyle: true,
  items: [{ id: 'one', label: 'One', color: '#0000ff' }],
};
async function setup() {
  const app = createGISApp();
  app.use(createOLAdapter({ tools: false, controls: false, interactions: false }));
  app.use(createVueUI());
  const target = document.createElement('div');
  document.body.append(target);
  await app.init({
    map: { center: [0, 0], zoom: 3 },
    layers: [
      {
        id: 'group',
        title: 'Group',
        type: 'GROUP',
        children: [
          {
            id: 'a',
            title: 'Layer A',
            type: 'geojson',
            zIndex: 100,
            source,
            legend,
            style: { fillColor: '#0000ff', strokeWidth: 2, pointRadius: 6 },
          },
          { id: 'b', title: 'Layer B', type: 'geojson', zIndex: -10, source },
        ],
      },
      { id: 'c', title: 'Layer C', type: 'geojson', zIndex: 50, source },
    ],
  });
  await app.mount(target);
  return {
    app,
    target,
    close: async () => {
      await app.dispose();
      target.remove();
    },
  };
}
async function click(root: ParentNode, selector: string) {
  root.querySelector<HTMLButtonElement>(selector)!.click();
  await nextTick();
}
async function fill(root: ParentNode, name: string, value: string) {
  const input = root.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
}
async function apply(root: ParentNode) {
  root
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flushPromises();
}

it('locates current data and reorders sibling layers and group blocks with actual OL zIndex changes', async () => {
  const { app, target, close } = await setup();
  try {
    const manager = target.querySelector('.gis-ui-layer-manager')!;
    expect(
      [...manager.querySelectorAll('.is-root')].map((row) => row.id.split('-row-')[1])
    ).toEqual(['group', 'c']);
    await click(manager, 'button[aria-label="图层配置 Group"]');
    expect(manager.querySelector('button[aria-label="定位图层 Layer A"]')).toBeNull();
    await click(manager, 'button[aria-label="定位图层 Group"]');
    await vi.waitFor(() => expect(app.map.getView().getCenter()?.[0]).toBeCloseTo(1113194.9079, 2));
    expect(app.map.getView().getZoom()).toBe(3);
    const handle = manager.querySelector<HTMLButtonElement>(
      '[id$="-row-group"] .gis-ui-layer-grip'
    )!;
    const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    const start = new Event('dragstart', { bubbles: true });
    Object.defineProperty(start, 'dataTransfer', { value: transfer });
    handle.dispatchEvent(start);
    const targetRow = manager.querySelector<HTMLElement>('[id$="-row-c"]')!;
    targetRow.dispatchEvent(
      new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 90 })
    );
    targetRow.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
    await nextTick();
    expect(transfer.setData).toHaveBeenCalledWith('text/plain', 'group');
    expect(manager.querySelector('.gis-ui-layer-name')!.textContent).toBe('Layer C');
    expect(app.layers.get('c')!.getMetadata().zIndex).toBeGreaterThan(
      app.layers.get('b')!.getMetadata().zIndex as number
    );
    expect(app.layers.get('a')!.getMetadata().zIndex).toBeGreaterThan(
      app.layers.get('b')!.getMetadata().zIndex as number
    );
    expect(
      useOLMap(app)
        .getLayers()
        .getArray()
        .find((layer) => layer.get('gisLayerId') === 'c')!
        .getZIndex()
    ).toBe(2);
    await app.layers.update('group', { zIndex: 20 });
    await nextTick();
    expect(app.layers.get('b')!.getMetadata().zIndex).toBe(20);
    expect(app.layers.get('a')!.getMetadata().zIndex).toBe(20.5);
    expect(manager.querySelector('.gis-ui-layer-name')!.textContent).toBe('Group');
    const originalHitTest = document.elementFromPoint;
    document.elementFromPoint = () => targetRow;
    try {
      const pointer = (type: string, coordinate: number) =>
        Object.assign(
          new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            button: 0,
            clientX: coordinate,
            clientY: coordinate,
          }),
          { pointerId: 7 }
        );
      handle.dispatchEvent(pointer('pointerdown', 0));
      document.dispatchEvent(pointer('pointermove', 90));
      document.dispatchEvent(pointer('pointerup', 90));
      await nextTick();
      expect(manager.querySelector('.gis-ui-layer-name')!.textContent).toBe('Layer C');
      expect(manager.querySelector('.is-dragging')).toBeNull();
    } finally {
      document.elementFromPoint = originalHitTest;
    }
    app.data.get('layer:a')!.update({ type: 'FeatureCollection', features: [] });
    await nextTick();
    app.data.get('layer:b')!.update({ type: 'FeatureCollection', features: [] });
    await nextTick();
    expect(
      manager.querySelector<HTMLButtonElement>('button[aria-label="定位图层 Group"]')!.disabled
    ).toBe(true);
    app.data.get('layer:a')!.update(point);
    await nextTick();
    expect(
      manager.querySelector<HTMLButtonElement>('button[aria-label="定位图层 Group"]')!.disabled
    ).toBe(false);
  } finally {
    await close();
  }
});

it('applies map styles and legend text together, cancels drafts and detects conflicting/deleted instances', async () => {
  const { app, target, close } = await setup();
  try {
    const manager = target.querySelector('.gis-ui-panel-host--legend')!;
    const layer = app.layers.get('a')!;
    const inactiveScheme = {
      id: 'inactive',
      title: 'Inactive scheme',
      type: 'category' as const,
      field: 'kind',
      items: [{ id: 'other', label: 'Other', values: ['other'], color: '#123456' }],
    };
    await layer.update({ legends: [...layer.legends, inactiveScheme] });
    const inactiveBefore = layer.legends.find(({ id }) => id === 'inactive');
    const version = layer.version;
    expect(target.querySelector('.gis-ui-layer-manager .gis-ui-layer-edit')).toBeNull();
    expect(manager.querySelector('.gis-ui-legend-metric')).toBeNull();
    expect(manager.querySelector('.gis-ui-legend-default-display')).toBeNull();
    await click(manager, '.gis-ui-legend-edit');
    await pickColor(manager, '#ff0000');
    await nextTick();
    expect(manager.querySelector('input[name="legendTitle"]')).toBeNull();
    expect(manager.querySelector('.gis-ui-legend-card-header h3')?.textContent).toBe('Layer A');
    await click(manager, '.gis-ui-legend-rule-tag');
    await fill(target, 'itemLabel-0', 'Edited item');
    await click(manager, '.gis-ui-legend-style-settings');
    let dialog = manager.querySelector('dialog[open]')!;
    expect(dialog.querySelector('[aria-pressed="true"]')?.textContent).toContain('基础样式');
    expect(layer.version).toBe(version);
    expect(dialog.querySelector('.gis-ui-layer-base-style .cp-value')?.textContent).toBe('#ff0000');
    await apply(manager.querySelector('.gis-ui-layer-editor')!);
    expect(layer.version).toBe(version);
    await fill(dialog, 'pointRadius', '12');
    await click(dialog, 'button[aria-label="关闭"]');
    expect(manager.querySelector('dialog')).toBeNull();
    expect(manager.querySelector('.gis-ui-legend-rule-value')?.textContent).toBe('Edited item');
    await click(manager, '.gis-ui-legend-style-settings');
    dialog = manager.querySelector('dialog[open]')!;
    expect(dialog.querySelector<HTMLInputElement>('input[name="pointRadius"]')!.value).toBe('6');
    await fill(dialog, 'pointRadius', '9');
    await apply(dialog);
    expect(manager.querySelector('dialog')).toBeNull();
    expect(manager.querySelector('.gis-ui-layer-editor')).toBeNull();
    expect(layer.version).toBe(version + 1);
    expect(layer.legends.find(({ id }) => id === 'inactive')).toEqual(inactiveBefore);
    expect(app.layers.get('a')!.style).toEqual({
      fillColor: '#ff0000',
      strokeColor: '#3399cc',
      strokeWidth: 2,
      pointRadius: 9,
    });
    const olLayer = useOLMap(app)
      .getLayers()
      .getArray()
      .find((layer) => layer.get('gisLayerId') === 'a') as VectorLayer;
    expect((olLayer.getStyle() as Style).getFill()!.getColor()).toBe('#ff0000');
    expect((olLayer.getStyle() as Style).getStroke()!.getWidth()).toBe(2);
    expect(((olLayer.getStyle() as Style).getImage() as CircleStyle).getRadius()).toBe(9);
    expect(app.layers.get('a')!.legend).toMatchObject({
      items: [{ label: 'Edited item', color: '#ff0000' }],
    });
    expect(app.layers.get('a')!.legend?.title).toBeUndefined();
    const legendPanel = target.querySelector('.gis-ui-panel-host--legend')!;
    expect(legendPanel.textContent).toContain('Edited item');
    await click(legendPanel, '.gis-ui-legend-edit');
    await pickColor(legendPanel, '#00ff00');
    await nextTick();
    await click(legendPanel, 'button[aria-label="关闭"]');
    expect((app.layers.get('a')!.style as { fillColor: string }).fillColor).toBe('#ff0000');
    await click(legendPanel, '.gis-ui-legend-edit');
    await click(legendPanel, '.gis-ui-legend-rule-tag');
    await fill(target, 'itemLabel-0', 'Stale draft');
    await click(legendPanel, '.gis-ui-legend-style-settings');
    await app.layers.update('a', { title: 'External title' });
    await nextTick();
    const conflictDialog = legendPanel.querySelector('dialog')!;
    expect(conflictDialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(
      true
    );
    await apply(conflictDialog);
    expect(layer.legend?.items?.[0]?.label).toBe('Edited item');
    await click(conflictDialog, 'button[aria-label="关闭"]');
    expect(legendPanel.querySelector('.gis-ui-legend-rule-value')?.textContent).toBe('Stale draft');
    expect(legendPanel.querySelector('[role="alert"]')!.textContent).toContain('其他操作');
    expect(legendPanel.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(
      true
    );
    await click(legendPanel, '.gis-ui-editor-conflict button');
    expect(legendPanel.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(
      false
    );
    await app.layers.remove('a');
    await app.layers.add({ id: 'a', title: 'Replacement', type: 'geojson', source, legend });
    await nextTick();
    expect(legendPanel.textContent).toContain('图层已移除');
    expect(legendPanel.querySelector('form')).toBeNull();
  } finally {
    await close();
  }
});

it('stages default legend removal and preserves base rendering and inactive schemes', async () => {
  const { app, target, close } = await setup();
  try {
    const panel = target.querySelector('.gis-ui-panel-host--legend')!;
    const layer = app.layers.get('a')!;
    const defaultId = layer.defaultLegendId;
    await layer.update({ legend: { ...layer.legendConfig!, title: 'Boundary' } });
    const scheme = {
      id: 'inactive',
      type: 'category' as const,
      field: 'kind',
      items: [{ id: 'other', label: 'Other', values: ['other'], color: '#123456' }],
    };
    await layer.update({ legends: [...layer.legends, scheme] });
    const inactiveBefore = layer.legends.find(({ id }) => id === scheme.id);
    const baseStyle = layer.style;
    const version = layer.version;
    const editor = () => panel.querySelector('.gis-ui-legend-quick-editor')!;
    const remove = () => click(editor(), '.gis-ui-legend-rule-remove');

    await click(panel, '.gis-ui-legend-edit');
    expect(editor().querySelector('h3')?.textContent).toBe('Layer A');
    expect(editor().querySelector('.gis-ui-legend-metric')).toBeNull();
    expect(editor().querySelector('.gis-ui-legend-rule-tag')).not.toBeNull();
    await remove();
    expect(editor().querySelector('.gis-ui-legend-metric')).toBeNull();
    expect(editor().textContent).not.toContain('待移除');
    expect(
      Array.from(editor().querySelectorAll('.gis-ui-legend-draft-footer button'), (button) =>
        button.getAttribute('aria-label')
      )
    ).toEqual(['撤销移除', '样式设置']);
    expect(layer.version).toBe(version);
    await click(editor(), 'button[aria-label="撤销移除"]');
    expect(editor().querySelector('.gis-ui-legend-rule-tag')).not.toBeNull();
    await remove();
    await click(editor(), 'button[aria-label="关闭"]');
    expect(layer.defaultLegendId).toBe(defaultId);
    expect(layer.version).toBe(version);

    await click(panel, '.gis-ui-legend-edit');
    await pickColor(editor(), '#ff0000');
    await remove();
    await click(editor(), '.gis-ui-legend-style-settings');
    const dialog = panel.querySelector('dialog')!;
    expect(dialog.querySelector('.gis-ui-layer-base-style .cp-value')?.textContent).toBe('#0000ff');
    expect(dialog.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
    await click(dialog, 'button[aria-label="关闭"]');
    expect(editor().querySelector('button[aria-label="撤销移除"]')).not.toBeNull();
    await apply(panel);
    expect(layer.version).toBe(version + 1);
    expect(layer.defaultLegendId).toBeNull();
    expect(layer.activeLegendId).toBeNull();
    expect(layer.legends).toEqual([inactiveBefore]);
    expect(layer.style).toEqual(baseStyle);
    const empty = panel.querySelector('.gis-ui-panel-empty');
    expect(empty?.querySelector('h3')?.textContent).toBe('暂无图例');
    expect(empty?.querySelector('p')?.textContent).toBe('可在图层管理的样式设置中添加图例。');
    expect(panel.querySelector('.gis-ui-legend-card')).toBeNull();
    await click(target, 'button[aria-label="图层配置 Group"]');
    await click(target, 'button[aria-label="样式设置 Layer A"]');
    const settings = target.querySelector('dialog')!;
    const clickSetting = async (label: string) => {
      [...settings.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === label)!
        .click();
      await nextTick();
    };
    await clickSetting('渲染与图例');
    await clickSetting('创建默认图例');
    expect(settings.querySelector<HTMLInputElement>('input[name="defaultLegendName"]')?.value).toBe(
      'Layer A'
    );
    await apply(settings);
    expect(layer.legend).toMatchObject({ title: 'Layer A', useLayerStyle: true });
    expect(layer.activeLegendId).toBeNull();
    expect(layer.legends).toContainEqual(inactiveBefore);
    const mapLayer = useOLMap(app)
      .getLayers()
      .getArray()
      .find((entry) => entry.get('gisLayerId') === 'a') as VectorLayer;
    expect((mapLayer.getStyle() as Style).getFill()?.getColor()).toBe('#0000ff');
  } finally {
    await close();
  }
});

it('removes a cleared thematic legend and falls back to the default or the saved empty state', async () => {
  const { app, target, close } = await setup();
  try {
    const layer = app.layers.get('a')!;
    const defaultId = layer.defaultLegendId;
    const panel = target.querySelector('.gis-ui-panel-host--legend')!;
    const scheme = {
      id: 'scores',
      title: 'Scores',
      field: 'score',
      type: 'interval' as const,
      ranges: [{ id: 'low', min: 0, max: 10, color: '#ff0000' }],
      noData: { id: 'missing', label: 'Missing', color: '#999999' },
    };
    await layer.update({ legends: [...layer.legends, scheme], activeLegendId: scheme.id });
    await nextTick();
    expect(panel.querySelector('.gis-ui-legend-heading h3')?.textContent).toBe('Scores');
    expect(panel.querySelector('.gis-ui-legend-metric-value')?.textContent).toBe('Layer A · score');
    const edit = () => click(panel, 'button[aria-label="样式与图例 Layer A"]');
    const editor = () => panel.querySelector('.gis-ui-legend-quick-editor')!;
    const remove = () => click(editor(), '.gis-ui-legend-rule-remove');
    await edit();
    expect(editor().textContent).toContain('Missing');
    expect(editor().textContent).not.toContain('添加无数据项');
    expect(editor().querySelector('input[aria-label="无数据 · 颜色"]')).toBeNull();
    const version = layer.version;
    await remove();
    expect(layer.version).toBe(version);
    expect(editor().querySelector('h3')?.textContent).toBe('Scores');
    expect(editor().querySelector('.gis-ui-legend-metric')?.textContent).toBe(
      'Layer A · score区间'
    );
    expect(editor().textContent).not.toContain('待移除');
    expect(editor().textContent).not.toContain('Missing');
    expect(
      Array.from(
        editor().querySelectorAll('.gis-ui-legend-thematic-draft-footer button'),
        (button) => button.getAttribute('aria-label') ?? button.textContent?.trim()
      )
    ).toEqual(['新增分段', '撤销删除', '样式设置']);
    await click(editor(), 'button[aria-label="撤销删除"]');
    expect(editor().querySelectorAll('.gis-ui-legend-rule-row')).toHaveLength(1);
    await remove();
    await apply(panel);
    expect(layer.legends.map(({ id }) => id)).toEqual([defaultId]);
    expect(layer.activeLegendId).toBeNull();
    expect(panel.textContent).not.toContain('Scores');
    expect(panel.textContent).toContain('One');

    await layer.update({ legends: [scheme], activeLegendId: scheme.id, defaultLegendId: null });
    await nextTick();
    await edit();
    await remove();
    await click(editor(), '.gis-ui-legend-style-settings');
    const dialog = panel.querySelector('dialog')!;
    expect(dialog.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
    await apply(dialog);
    expect(layer.legends).toEqual([]);
    expect(panel.textContent).toContain('暂无图例');
    expect(panel.querySelector('.gis-ui-legend-card')).toBeNull();
  } finally {
    await close();
  }
});

it('preserves configured opacity on base and classified strokes when editing line width', async () => {
  const { app, target, close } = await setup();
  try {
    const layer = await app.layers.add({
      id: 'lines',
      title: 'Lines',
      type: 'geojson',
      source: {
        type: 'inline',
        data: {
          type: 'FeatureCollection',
          features: ['primary', 'secondary'].map((kind) => ({
            type: 'Feature',
            properties: { kind },
            geometry: {
              type: 'LineString',
              coordinates: [
                [10, 20],
                [11, 21],
              ],
            },
          })),
        },
      },
      style: { strokeColor: 'rgba(51, 153, 204, 0.5)', strokeOpacity: 0.4 },
      legend: {
        type: 'category',
        field: 'kind',
        items: [{ id: 'primary', label: 'Primary', values: ['primary'], color: '#ff0000' }],
      },
    });
    await nextTick();
    await click(target, 'button[aria-label="样式设置 Lines"]');
    const dialog = target.querySelector('.gis-ui-layer-style-dialog')!;
    expect(dialog.querySelector('input[name="fillOpacity"]')).toBeNull();
    expect(dialog.querySelector('input[name="strokeOpacity"]')).toBeNull();
    await fill(dialog, 'strokeWidth', '4');
    expect(dialog.querySelector('svg[stroke-opacity="0.4"]')).not.toBeNull();
    expect(layer.style?.strokeOpacity).toBe(0.4);
    await apply(dialog);
    expect(layer.style?.strokeWidth).toBe(4);
    expect(layer.style?.strokeOpacity).toBe(0.4);
    const olLayer = useOLMap(app)
      .getLayers()
      .getArray()
      .find((candidate) => candidate.get('gisLayerId') === 'lines') as VectorLayer;
    const stroke = (kind: string) => {
      const feature = olLayer
        .getSource()!
        .getFeatures()
        .find((entry) => entry.get('kind') === kind)!;
      const getStyle = olLayer.getStyleFunction()!;
      return (getStyle(feature, 1) as Style).getStroke()!.getColor();
    };
    expect(stroke('primary')).toEqual([255, 0, 0, 0.4]);
    expect(stroke('secondary')).toEqual([51, 153, 204, 0.2]);
    const panel = target.querySelector('.gis-ui-panel-host--legend')!;
    expect(panel.querySelector('line[stroke-opacity="0.4"]')).not.toBeNull();
    await click(target, 'button[aria-label="样式设置 Lines"]');
    const reopened = target.querySelector('.gis-ui-layer-style-dialog')!;
    await click(reopened, '.gis-ui-layer-base-style .cp-trigger');
    const slider = reopened.querySelector<HTMLInputElement>('.cp-alpha')!;
    expect(slider.value).toBe('20');
    slider.value = '60';
    slider.dispatchEvent(new Event('input'));
    await nextTick();
    expect(reopened.querySelector('svg[stroke-opacity="0.6"]')?.getAttribute('stroke')).toBe(
      '#3399cc'
    );
    await apply(reopened);
    expect(layer.style).toMatchObject({ strokeColor: '#3399cc', strokeOpacity: 0.6 });
    expect(stroke('secondary')).toEqual([51, 153, 204, 0.6]);
  } finally {
    await close();
  }
});
