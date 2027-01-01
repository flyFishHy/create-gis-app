import { pickColor } from './pick-color.js';
import { createGISApp, type LayerStyle } from '@gis-kit/gis-core';
import { flushPromises } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createFakeLayerDefinition, createFakeMapPlugin } from '../../core/test/fake-map.js';
import { createVueUI } from '../src/vue-ui.js';

it('resets to the creation appearance after a hidden edit, failed reset and same-ID replacement', async () => {
  let rejectReset = false;
  const app = createGISApp()
    .use(
      createFakeMapPlugin(undefined, {
        vector: createFakeLayerDefinition((config) => {
          let style = config.style ?? { strokeWidth: 2 };
          return {
            capabilities: { styling: { editable: true, getStyle: () => style } },
            commitUpdate(patch) {
              if (rejectReset && patch.style?.strokeWidth === 2) {
                throw new Error('Could not apply the baseline');
              }
              style = patch.style ?? style;
            },
            setVisible() {},
            setZIndex() {},
            dispose() {},
          };
        }),
      })
    )
    .use(createVueUI({ config: { locale: 'en' } }));
  const host = document.createElement('div');
  document.body.append(host);
  const legend = {
    id: 'saved',
    type: 'category',
    field: 'kind',
    items: [{ id: 'rule', label: 'Initial', values: ['one'] }],
  } as const;
  const reset = async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="Reset Layer"]')!.click();
    await flushPromises();
  };
  try {
    await app.init({
      layers: [{ id: 'layer', type: 'vector', title: 'Layer', visible: false, legend }],
    });
    const initial = app.layers.get('layer')!;
    expect(initial.getInitialAppearance().style).toEqual({ strokeWidth: 2 });
    await initial.update({ style: { strokeWidth: 8 }, zIndex: 3 });
    await app.mount(host);
    expect(host.querySelector('[aria-label="Reset Layer"]')).toBeNull();
    app.layers.setVisibility('layer', true);
    await nextTick();
    rejectReset = true;
    const version = initial.version;
    await reset();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not apply the baseline'
    );
    expect(initial.version).toBe(version);
    expect(initial.style?.strokeWidth).toBe(8);
    rejectReset = false;
    await reset();
    expect(initial.style?.strokeWidth).toBe(2);
    expect(initial.zIndex).toBe(3);
    expect(initial.visible).toBe(true);
    await initial.dispose();
    const replacement = await app.layers.add({
      id: 'layer',
      type: 'vector',
      title: 'Layer',
      legend,
      style: { strokeWidth: 4 },
    });
    await replacement.update({ style: { strokeWidth: 9 } });
    await reset();
    expect(replacement.style?.strokeWidth).toBe(4);
    expect(initial.getInitialAppearance().style?.strokeWidth).toBe(2);
  } finally {
    await app.dispose();
    host.remove();
  }
});

it('edits supported root and hidden child layers, preserving excluded fields and thematic rules', async () => {
  const commits = vi.fn();
  const app = createGISApp()
    .use(
      createFakeMapPlugin(undefined, {
        vector: createFakeLayerDefinition((config) => {
          let style: LayerStyle = {
            fillColor: '#235599',
            ...(config.id === 'root' ? { fillOpacity: 0.45 } : {}),
            strokeWidth: 2,
            pointRadius: 4,
          };
          return {
            capabilities: { styling: { editable: true, thematic: true, getStyle: () => style } },
            getFields: () => [
              { name: 'kind', type: 'string' },
              { name: 'score', type: 'number' },
            ],
            getFieldValues: (field) => (field === 'kind' ? ['a', 'b'] : [1, 10, 20]),
            getFieldObservations: (field) => (field === 'kind' ? ['b', 'a', 'b', null] : [1, 20]),
            getMetadata: () => ({ styleGeometry: config.id === 'root' ? 'point' : 'line' }),
            commitUpdate(patch) {
              if (patch.style?.strokeWidth === 13) {
                throw new Error('Adapter rejected the style');
              }
              commits(patch);
              if (patch.style) style = patch.style;
              return undefined;
            },
            setVisible() {},
            setZIndex() {},
            dispose() {},
          };
        }),
        tile: createFakeLayerDefinition(),
      })
    )
    .use(createVueUI({ config: { locale: 'en' } }));
  const target = document.createElement('div');
  document.body.append(target);
  const open = () => target.querySelector<HTMLDialogElement>('.gis-ui-layer-style-dialog');
  const click = (label: string) =>
    target.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
  const setWidth = (width: string) => {
    const input = open()!.querySelector<HTMLInputElement>('input[name="strokeWidth"]')!;
    input.value = width;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const save = () =>
    open()!
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  try {
    await app.init({
      layers: [
        { id: 'root', type: 'vector', title: 'Root' },
        { id: 'tile', type: 'tile', title: 'Tiles' },
        {
          id: 'group',
          type: 'GROUP',
          title: 'Group',
          visible: false,
          children: [
            {
              id: 'child',
              type: 'vector',
              title: 'Child',
              legend: {
                type: 'category',
                field: 'kind',
                items: [{ id: 'one', label: 'One', values: ['one'], color: '#00ff00' }],
              },
            },
          ],
        },
      ],
    });
    await app.mount(target);
    expect(
      target.querySelector(
        '[aria-label="Style settings Group"], [aria-label="Style settings Tiles"]'
      )
    ).toBeNull();
    click('Style settings Root');
    await nextTick();
    expect(open()!.querySelector('circle')).not.toBeNull();
    setWidth('8');
    await nextTick();
    [...open()!.querySelectorAll('button')]
      .find((button) => button.textContent === 'Cancel')!
      .click();
    await nextTick();
    expect(commits).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Style settings Root');
    const clickText = (text: string) =>
      [...open()!.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === text)!
        .click();
    const selectField = async (name: string) => {
      open()!.querySelector<HTMLButtonElement>('.gis-ui-legend-metric [role="combobox"]')!.click();
      await nextTick();
      [...open()!.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((option) => option.textContent?.trim() === name)!
        .click();
      await nextTick();
    };
    click('Style settings Root');
    await nextTick();
    setWidth('9');
    expect(
      open()!.querySelector('[name="fillOpacity"],[name="strokeOpacity"],input[type="color"]')
    ).toBeNull();
    expect(open()!.querySelectorAll('.cp-trigger')).toHaveLength(2);
    expect(open()!.querySelector<HTMLInputElement>('input[name="strokeWidth"]')?.type).toBe(
      'number'
    );
    await pickColor(open()!, '#a78bfa');
    expect(commits).not.toHaveBeenCalled();
    const preview = open()!.querySelector('.gis-ui-layer-style-preview svg')!;
    expect(preview.getAttribute('fill')).toBe('#a78bfa');
    expect(preview.getAttribute('fill-opacity')).toBe('0.45');
    const trigger = open()!.querySelector<HTMLButtonElement>('.cp-trigger')!;
    trigger.click();
    await nextTick();
    const alpha = open()!.querySelector<HTMLInputElement>('.cp-alpha')!;
    expect(alpha.value).toBe('45');
    alpha.value = '30';
    alpha.dispatchEvent(new Event('input'));
    await nextTick();
    expect(preview.getAttribute('fill-opacity')).toBe('0.3');
    expect(preview.getAttribute('fill')).toBe('#a78bfa');
    expect(commits).not.toHaveBeenCalled();
    trigger.click();
    clickText('Rendering & legends');
    await nextTick();
    expect(open()!.querySelector('.gis-ui-panel-empty')?.textContent).toContain(
      'No thematic legend configured'
    );
    expect(open()!.querySelector('.gis-ui-legend-editor')).toBeNull();
    clickText('Create default legend');
    await nextTick();
    const initialName = open()!.querySelector<HTMLInputElement>('input[name="defaultLegendName"]')!;
    initialName.value = 'Base symbol';
    initialName.dispatchEvent(new Event('input', { bubbles: true }));
    clickText('Done editing');
    await nextTick();
    expect(open()!.querySelector('.gis-ui-layer-default-legend')?.textContent).toContain(
      'Base symbol'
    );
    expect(app.layers.get('root')?.defaultLegendId).toBeNull();
    clickText('New thematic scheme');
    await nextTick();
    expect(
      [...open()!.querySelectorAll('.gis-ui-legend-classification button')].map(
        (button) => button.textContent
      )
    ).toEqual(['Category', 'Interval']);
    clickText('Category');
    await nextTick();
    await selectField('kind');
    clickText('Generate rules');
    await nextTick();
    open()!
      .querySelector<HTMLButtonElement>('.gis-ui-legend-category-row [role="combobox"]')!
      .click();
    await nextTick();
    const valueMenu = open()!.querySelector('.gis-ui-multi-menu')!;
    expect(valueMenu.querySelector('[role="option"][aria-label="a"]')).not.toBeNull();
    valueMenu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    expect(open()!.querySelector('.gis-ui-multi-menu')).toBeNull();
    clickText('Base style');
    await nextTick();
    expect(open()!.querySelector<HTMLInputElement>('input[name="strokeWidth"]')?.value).toBe('9');
    save();
    await flushPromises();
    expect(commits).toHaveBeenCalledOnce();
    expect(commits.mock.calls[0]?.[0]).toMatchObject({
      style: { strokeWidth: 9, fillColor: '#a78bfa', fillOpacity: 0.3 },
      legend: { type: 'category', field: 'kind', items: [{ values: ['b'] }, { values: ['a'] }] },
    });
    click('Style settings Root');
    await nextTick();
    clickText('Rendering & legends');
    await nextTick();
    const list = open()!.querySelector('table')!;
    const defaultSection = open()!.querySelector('.gis-ui-layer-default-legend')!;
    expect(defaultSection.querySelector('h4')?.textContent).toBe('Default legend');
    const defaultHelp = defaultSection.querySelector<HTMLButtonElement>(
      'button[aria-label="About the default legend"]'
    )!;
    expect(defaultHelp.querySelector('svg')).not.toBeNull();
    expect(open()!.querySelector('[role="tooltip"]')).toBeNull();
    defaultHelp.focus();
    await nextTick();
    expect(open()!.querySelector('[role="tooltip"]')?.textContent).toBe('Follows base style');
    defaultHelp.blur();
    await nextTick();
    expect(open()!.querySelector('[role="tooltip"]')).toBeNull();
    expect(
      list.compareDocumentPosition(open()!.querySelector('.gis-ui-layer-legend-create')!)
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect([...list.querySelectorAll('thead th')].map((column) => column.textContent)).toEqual([
      'Active',
      'Scheme name',
      'Field',
      'Type',
      'Symbol',
      'Actions',
    ]);
    expect(
      [...list.querySelectorAll('tbody tr > *')].slice(1, 4).map((cell) => cell.textContent)
    ).toEqual(['Root', 'kind', 'Category']);
    expect(
      list.querySelectorAll('.gis-ui-layer-legend-symbols .gis-ui-legend-swatch circle')
    ).toHaveLength(2);
    expect(open()!.querySelector('.gis-ui-legend-editor')).toBeNull();
    expect(open()!.querySelector('nav [aria-current="page"]')?.textContent).toBe(
      'Thematic schemes'
    );
    click('Edit');
    await nextTick();
    expect(open()!.querySelector('table')).toBeNull();
    expect(open()!.querySelector('nav [aria-current="page"]')?.textContent).toBe('Edit');
    const editor = open()!.querySelector('.gis-ui-legend-editor')!;
    expect(
      [...editor.querySelectorAll('.gis-ui-layer-legend-editor-actions button')].map((button) =>
        button.textContent?.trim()
      )
    ).toEqual(['Cancel editing', 'Done editing']);
    const metric = open()!.querySelector('.gis-ui-legend-editor-field')!;
    expect(metric.querySelector(':scope > span')?.textContent).toBe('Metric');
    expect(metric.querySelector('[role="combobox"]')?.getAttribute('aria-label')).toBe('Metric');
    expect(metric.querySelector('.gis-ui-legend-mode')).toBeNull();
    clickText('Interval');
    await nextTick();
    expect(editor.querySelector('.gis-ui-legend-rule-list')?.textContent).toContain(
      'Select a field'
    );
    expect(
      [...editor.querySelectorAll<HTMLButtonElement>('.gis-ui-legend-editor-footer button')].map(
        (button) => button.disabled
      )
    ).toEqual([true, true]);
    clickText('Thematic schemes');
    await nextTick();
    clickText('New thematic scheme');
    await nextTick();
    expect(open()!.querySelector('nav [aria-current="page"]')?.textContent).toBe('New');
    clickText('Interval');
    await nextTick();
    await selectField('score');
    clickText('Generate rules');
    await nextTick();
    clickText('Done editing');
    await nextTick();
    expect(open()!.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(open()!.querySelector('nav [aria-current="page"]')?.textContent).toBe(
      'Thematic schemes'
    );
    expect(app.layers.get('root')?.legends).toHaveLength(2);
    save();
    await flushPromises();
    expect(commits).toHaveBeenCalledOnce();
    expect(app.layers.get('root')?.legends.map(({ field }) => field)).toEqual([
      undefined,
      'kind',
      'score',
    ]);
    expect(app.layers.get('root')?.legend?.field).toBe('kind');
    expect(app.layers.get('root')?.legends[2]?.ranges).toHaveLength(5);

    click('Style settings Root');
    await nextTick();
    clickText('Rendering & legends');
    await nextTick();
    const switches = () => [
      ...open()!.querySelectorAll<HTMLButtonElement>('tbody [role="switch"]'),
    ];
    expect(switches().map((control) => control.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
    ]);
    const backupRow = switches()[1]!.closest('tr')!;
    backupRow.querySelector<HTMLButtonElement>('[aria-label="Edit"]')!.click();
    await nextTick();
    const legendName = open()!.querySelector<HTMLInputElement>('input[name="legendTitle"]')!;
    legendName.value = 'Score ranges';
    legendName.dispatchEvent(new Event('input', { bubbles: true }));
    clickText('Done editing');
    await nextTick();
    expect(open()!.querySelector('tbody')?.textContent).toContain('Score ranges');
    switches()[1]!.click();
    await nextTick();
    expect(switches().map((control) => control.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
    ]);
    expect(app.layers.get('root')?.legend?.field).toBe('kind');
    save();
    await flushPromises();
    expect(commits.mock.calls[1]?.[0]).toMatchObject({
      legend: { field: 'score', type: 'interval', title: 'Score ranges' },
    });

    click('Style settings Root');
    await nextTick();
    clickText('Rendering & legends');
    await nextTick();
    const defaultChoice = open()!.querySelector<HTMLButtonElement>(
      '[aria-label="Use default legend"]'
    )!;
    expect(defaultChoice.getAttribute('aria-pressed')).toBe('false');
    defaultChoice.click();
    await nextTick();
    expect(defaultChoice.getAttribute('aria-pressed')).toBe('true');
    expect(app.layers.get('root')?.legend?.field).toBe('score');
    expect(switches().map((control) => control.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
    ]);
    click('Delete');
    await nextTick();
    expect(open()!.querySelectorAll('tbody tr')).toHaveLength(1);
    save();
    await flushPromises();
    const root = app.layers.get('root')!;
    expect(commits.mock.calls[2]?.[0]).toMatchObject({
      legend: { title: 'Base symbol', useLayerStyle: true },
    });
    expect(root.activeLegendId).toBeNull();
    expect(root.legend?.id).toBe(root.defaultLegendId);
    expect(root.legends[1]?.field).toBe('score');

    click('Style settings Root');
    await nextTick();
    clickText('Rendering & legends');
    await nextTick();
    click('Edit default legend name');
    await nextTick();
    const renamed = open()!.querySelector<HTMLInputElement>('input[name="defaultLegendName"]')!;
    renamed.value = 'Renamed base symbol';
    renamed.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    save();
    await flushPromises();
    expect(root.legend?.items?.[0]).toMatchObject({ label: 'Renamed base symbol' });

    click('Style settings Root');
    await nextTick();
    clickText('Rendering & legends');
    await nextTick();
    click('Delete default legend');
    await nextTick();
    save();
    await flushPromises();
    expect(root.legend).toBeUndefined();
    expect(root.legends).toHaveLength(1);
    commits.mockClear();
    click('Layer settings Group');
    await nextTick();
    click('Style settings Child');
    await nextTick();
    expect(open()!.querySelector('polyline')).not.toBeNull();
    expect(open()!.querySelectorAll('.gis-ui-layer-style-options[role="group"]')).toHaveLength(2);
    expect(
      open()!.querySelector('input[name="pointRadius"], input[name="fillOpacity"]')
    ).toBeNull();
    setWidth('5');
    await app.layers.update('child', { title: 'Renamed child' });
    commits.mockClear();
    await nextTick();
    expect(open()!.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    save();
    expect(commits).not.toHaveBeenCalled();
    open()!.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    await nextTick();
    setWidth('13');
    await nextTick();
    save();
    await flushPromises();
    expect(open()!.querySelector('[role="alert"]')?.textContent).toContain('Adapter rejected');
    expect(open()!.querySelector<HTMLInputElement>('input[name="strokeWidth"]')?.value).toBe('13');
    setWidth('6');
    clickText('Dotted');
    clickText('Flat');
    await nextTick();
    save();
    await flushPromises();
    expect(open()).toBeNull();
    expect(commits).toHaveBeenCalledExactlyOnceWith({
      style: {
        fillColor: '#235599',
        strokeWidth: 6,
        pointRadius: 4,
        lineDash: 'dotted',
        lineCap: 'butt',
      },
    });
    expect(app.layers.get('child')?.legend?.field).toBe('kind');
    click('Style settings Renamed child');
    await nextTick();
    await app.layers.remove('child');
    await app.layers.addChild('group', { id: 'child', type: 'vector' });
    await nextTick();
    expect(open()!.querySelector('[role="alert"]')?.textContent).toContain('removed');
    save();
    expect(commits).toHaveBeenCalledTimes(1);
  } finally {
    await app.dispose();
    target.remove();
  }
});

it('edits only declared fields for an unknown type and preserves the rest of its style', async () => {
  const commit = vi.fn();
  const app = createGISApp()
    .use(
      createFakeMapPlugin(undefined, {
        'unknown-beam': createFakeLayerDefinition(() => ({
          capabilities: {
            styling: {
              editable: true,
              getStyle: () => undefined,
              getStyleDescriptor: () => ({ symbol: 'sector', editableProperties: ['strokeWidth'] }),
            },
          },
          setVisible() {},
          setZIndex() {},
          dispose() {},
          commitUpdate(patch) {
            commit(patch);
            return undefined;
          },
        })),
      })
    )
    .use(createVueUI({ config: { locale: 'en' } }));
  const target = document.createElement('div');
  document.body.append(target);
  try {
    await app.init({
      layers: [
        {
          id: 'beam',
          type: 'unknown-beam',
          title: 'Beam',
          style: { fillColor: '#003366', strokeWidth: 2 },
        },
      ],
    });
    await app.mount(target);
    const open = async () => {
      target.querySelector<HTMLButtonElement>('button[aria-label="Style settings Beam"]')?.click();
      await nextTick();
      const dialog = target.querySelector<HTMLDialogElement>('.gis-ui-layer-style-dialog');
      if (!dialog) throw new Error('Expected a style dialog');
      return dialog;
    };
    const edit = (dialog: HTMLDialogElement) => {
      const width = dialog.querySelector<HTMLInputElement>('input[name="strokeWidth"]');
      if (!width) throw new Error('Expected the declared width input');
      width.value = '4';
      width.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const first = await open();
    expect(first.querySelector('.gis-ui-layer-style-preview path')).not.toBeNull();
    expect(
      first.querySelector('.gis-ui-layer-base-style .cp-trigger, [name="pointRadius"]')
    ).toBeNull();
    edit(first);
    [...first.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Cancel')
      ?.click();
    await nextTick();
    expect(commit).not.toHaveBeenCalled();

    const second = await open();
    edit(second);
    await nextTick();
    second
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(commit).toHaveBeenCalledExactlyOnceWith({
      style: { fillColor: '#003366', strokeWidth: 4 },
    });
  } finally {
    await app.dispose();
    target.remove();
  }
});
