import { pickColor } from './pick-color.js';
import { expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import LegendEditor from '../src/components/LegendEditor.vue';
import SvgIcon from '../src/components/SvgIcon.vue';
import type { LegendEditValue } from '../src/components/legend-editor-types.js';

const style = Object.freeze({
  fillColor: '#0000ff',
  strokeColor: '#111111',
  strokeWidth: 2,
  pointRadius: 6,
});
it('edits enum drafts with the shared color picker and preserves full style until submit', async () => {
  const legend = Object.freeze({
    type: 'category' as const,
    field: 'kind',
    items: Object.freeze([
      Object.freeze({ id: 'one', value: 'a', label: 'One', color: '#0000ff' }),
    ]),
  });
  const wrapper = mount(LegendEditor, { props: { legend, layerStyle: style } });
  try {
    expect(wrapper.get('button[aria-label="Color 1"]').attributes('aria-haspopup')).toBe('dialog');
    await pickColor(wrapper.element, '#ff0000');
    await wrapper.get('button[aria-label="Color 1"]').trigger('click');
    const opacity = document.querySelector<HTMLInputElement>('.cp-alpha')!;
    opacity.value = '60';
    opacity.dispatchEvent(new Event('input'));
    await nextTick();
    expect(wrapper.get('.gis-ui-legend-swatch rect').attributes('fill')).toBe('#ff000099');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await wrapper.get('input[name="itemLabel-0"]').setValue('Renamed');
    expect(wrapper.find('button[aria-label="Reset"]').exists()).toBe(false);
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.find('input[aria-label="Unmatched values"]').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    const value = wrapper.emitted('submit')![0]![0] as LegendEditValue;
    expect(value.style).toEqual(style);
    expect(value.legend?.items?.[0]).toMatchObject({
      label: 'Renamed',
      values: ['a'],
      color: '#ff000099',
    });
    expect(legend.items[0]!.label).toBe('One');
    expect(style.fillColor).toBe('#0000ff');
    await wrapper.get('button[aria-label="Close"]').trigger('click');
    expect(wrapper.emitted('cancel')).toHaveLength(1);
    expect(wrapper.find('input[name="legendTitle"]').exists()).toBe(false);
    expect(wrapper.find('select[name="legendType"]').exists()).toBe(false);
  } finally {
    wrapper.unmount();
  }
});

it('edits grouped values through a multi-select, keeps titles/type fixed and protects other groups', async () => {
  const original = {
    type: 'category' as const,
    title: 'Legend label',
    field: 'kind',
    items: [
      { id: 'a', label: 'Cities', values: ['urban', 'suburban'], color: '#00ff00' },
      { id: 'b', label: 'Regions', values: ['regional'], color: '#ff0000' },
    ],
  };
  const wrapper = mount(LegendEditor, {
    props: {
      title: 'Sampling sites',
      legend: original,
      fields: [{ name: 'kind', type: 'string' }],
      getFieldValues: () => ['urban', 'suburban', 'regional', 'new'],
    },
    attachTo: document.body,
  });
  try {
    expect(wrapper.get('h3').text()).toBe('Sampling sites');
    expect(wrapper.find('input[name="legendTitle"]').exists()).toBe(false);
    expect(wrapper.find('[name="legendType"]').exists()).toBe(false);
    await wrapper.get('[aria-label="Matching values 1"]').trigger('click');
    expect(
      document
        .querySelector('[role="option"][aria-label="regional"]')
        ?.getAttribute('aria-disabled')
    ).toBe('true');
    document.querySelector<HTMLElement>('[role="option"][aria-label="new"]')!.click();
    await nextTick();
    document
      .querySelector<HTMLInputElement>('.gis-ui-multi-search input')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await nextTick();
    await wrapper.get('form').trigger('submit');
    const value = wrapper.emitted('submit')![0]![0] as LegendEditValue;
    expect(value.legend?.items?.[0]?.values).toEqual(['urban', 'suburban', 'new']);
    expect(value.legend?.title).toBe('Legend label');
    expect(original.items[0]?.values).toEqual(['urban', 'suburban']);
  } finally {
    wrapper.unmount();
  }
});

it('adds and removes intervals, validates overlaps and sorts boundaries on save', async () => {
  const wrapper = mount(LegendEditor, {
    props: {
      layerStyle: style,
      legend: {
        type: 'interval',
        field: 'count',
        ranges: [{ id: 'a', min: 0, max: 100, color: '#ff0000' }],
      },
    },
  });
  try {
    await wrapper.get('.gis-ui-legend-add').trigger('click');
    expect((wrapper.get('input[name="rangeMin-1"]').element as HTMLInputElement).value).toBe('100');
    await wrapper.get('input[name="rangeMin-1"]').setValue('50');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.get('[role="alert"]').text()).toContain('non-overlapping');
    await wrapper.get('input[name="rangeMin-1"]').setValue('100');
    await wrapper.get('form').trigger('submit');
    const value = wrapper.emitted('submit')![0]![0] as LegendEditValue;
    expect(value.legend?.ranges).toHaveLength(2);
    await wrapper.get('button[aria-label="Delete 1"]').trigger('click');
    expect(wrapper.findAll('.gis-ui-legend-rule-row')).toHaveLength(1);
  } finally {
    wrapper.unmount();
  }
});

it('hands off the raw quick draft and keeps classification controls out of quick mode', async () => {
  const wrapper = mount(LegendEditor, {
    props: {
      layerStyle: style,
      quick: true,
      styleSettings: true,
      legend: {
        type: 'interval',
        field: 'count',
        ranges: [{ id: 'area', min: 0, max: 10, color: '#0000ff' }],
      },
      getFieldValues: () => [1, 5],
    },
    attachTo: document.body,
  });
  try {
    expect(wrapper.find('.gis-ui-select-trigger').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('Generate rules');
    expect(wrapper.find('input[name="rangeLabel-0"]').exists()).toBe(false);
    expect(wrapper.find('input[name="legendTitle"]').exists()).toBe(false);
    const settings = wrapper.get('.gis-ui-legend-style-settings');
    expect(wrapper.get('.gis-ui-legend-boundary-separator').text()).toBe('-');
    expect(settings.getComponent(SvgIcon).props('name')).toBe('palette');
    const tag = wrapper.get('.gis-ui-legend-rule-tag');
    expect(tag.classes()).not.toContain('is-named');
    await tag.trigger('click');
    await nextTick();
    const popover = document.querySelector('.gis-ui-legend-rule-popover')!;
    const name = popover.querySelector<HTMLInputElement>('input[name="rangeLabel-0"]')!;
    expect(name.placeholder).toBe('[0, 10)');
    expect(wrapper.find('input[name="rangeLabel-0"]').exists()).toBe(false);
    name.value = 'Low';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(tag.classes()).toContain('is-named');
    popover.querySelector<HTMLButtonElement>('button:last-child')!.click();
    await nextTick();
    expect(document.querySelector('.gis-ui-legend-rule-popover')).toBeNull();
    const upperBoundary = wrapper.get('[aria-label="Include upper boundary 1"]');
    expect(upperBoundary.attributes('title')).toBe('Include upper boundary');
    await upperBoundary.trigger('click');
    expect(upperBoundary.text()).toBe(']');
    await wrapper.get('input[name="rangeMin-0"]').setValue('');
    expect(wrapper.find('input[aria-label="Unmatched values"]').exists()).toBe(false);
    await settings.trigger('click');
    const draft = wrapper.emitted('openSettings')![0]![0];
    expect(draft).toMatchObject({
      legend: { ranges: [{ label: 'Low', min: NaN, includeMax: true }] },
      style: {},
    });
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.find('dialog').exists()).toBe(false);
  } finally {
    wrapper.unmount();
  }
});

it('edits a single optional no-data entry after the rules without changing base styling', async () => {
  const wrapper = mount(LegendEditor, {
    props: {
      layerStyle: style,
      legend: {
        type: 'category',
        field: 'kind',
        items: [{ id: 'one', label: 'One', values: ['a'], color: '#ff0000' }],
      },
    },
    attachTo: document.body,
  });
  try {
    const add = () =>
      wrapper.findAll('button').find((button) => button.text() === 'Add no-data entry');
    expect(wrapper.find('.gis-ui-legend-no-data-editor').exists()).toBe(false);
    await add()!.trigger('click');
    const row = wrapper.get('.gis-ui-legend-no-data-editor');
    expect(row.element.nextElementSibling?.className).toBe('gis-ui-legend-editor-footer');
    expect(add()).toBeUndefined();
    await pickColor(row.element, '#ffc000');
    await row.get('[aria-label="Edit no-data name"]').trigger('click');
    await nextTick();
    const input = document.querySelector<HTMLInputElement>('input[name="noDataLabel"]')!;
    input.value = 'Missing classification';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(wrapper.emitted('submit')).toBeUndefined();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')?.[0]?.[0]).toMatchObject({
      style,
      legend: { noData: { label: 'Missing classification', color: '#ffc000' } },
    });
    await row.get('[aria-label="Delete no-data entry"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    expect((wrapper.emitted('submit')?.[1]?.[0] as LegendEditValue).legend?.noData).toBeUndefined();
  } finally {
    wrapper.unmount();
  }
});

it('restores a value-derived category name in the tag popover and removes rules', async () => {
  const wrapper = mount(LegendEditor, {
    props: {
      quick: true,
      title: 'Monitoring area',
      legend: {
        type: 'category',
        title: 'Habitat',
        field: 'kind',
        items: [
          { id: 'one', label: 'Woodland', values: ['wood'] },
          { id: 'two', label: 'Wetland', values: ['wet'] },
        ],
      },
    },
    attachTo: document.body,
  });
  try {
    expect(wrapper.text()).toContain('Woodland');
    expect(wrapper.get('h3').text()).toBe('Habitat');
    expect(wrapper.get('.gis-ui-legend-metric-value').text()).toBe('Monitoring area · kind');
    expect(wrapper.find('input[name="itemLabel-0"]').exists()).toBe(false);
    const tag = wrapper.get('button[aria-label="Edit display name 1"]');
    await tag.trigger('click');
    await nextTick();
    const popover = document.querySelector('.gis-ui-legend-rule-popover')!;
    popover.querySelector<HTMLButtonElement>('button')!.click();
    await nextTick();
    expect(tag.classes()).not.toContain('is-named');
    expect(wrapper.text()).toContain('wood');
    expect(wrapper.text()).not.toContain('Woodland');
    popover.querySelector<HTMLButtonElement>('button:last-child')!.click();
    await nextTick();
    await wrapper.get('[aria-label="Delete rule 2"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    const value = wrapper.emitted('submit')![0]![0] as LegendEditValue;
    expect(value.legend).toMatchObject({
      title: 'Habitat',
      items: [{ id: 'one', label: '', values: ['wood'] }],
    });
    expect(value.legend?.items).toHaveLength(1);
  } finally {
    wrapper.unmount();
  }
});

it('keeps rules on generation errors and only falls back when observations are unavailable', async () => {
  const getFieldValues = vi.fn(() => [0, 8]);
  const wrapper = mount(LegendEditor, {
    props: {
      legend: {
        type: 'interval',
        field: 'value',
        ranges: [{ id: 'existing', min: 0, max: 20, color: '#123456' }],
      },
      getFieldValues,
      getFieldObservations: () => [],
    },
  });
  try {
    const generate = () =>
      wrapper
        .findAll('button')
        .find((button) => button.text() === 'Generate rules')!
        .trigger('click');
    getFieldValues.mockClear();
    await generate();
    expect(wrapper.get('[role="alert"]').text()).toContain('no suitable values');
    await wrapper.setProps({ getFieldObservations: () => [3, 3] });
    await generate();
    expect(wrapper.get('[role="alert"]').text()).toContain('Switch to category');
    await wrapper.setProps({ getFieldObservations: () => [3, '3'] });
    await generate();
    expect(wrapper.get('[role="alert"]').text()).toContain('all valid values to be numeric');
    await wrapper.setProps({
      getFieldObservations: () => {
        throw new Error('unavailable');
      },
    });
    await generate();
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not read observations');
    expect(getFieldValues).not.toHaveBeenCalled();
    expect(wrapper.findAll('input[name^="rangeMin-"]')).toHaveLength(1);
    await wrapper.get('form').trigger('submit');
    const unchanged = wrapper.emitted('submit')?.[0]?.[0] as LegendEditValue;
    expect(unchanged.legend?.ranges).toEqual([
      { id: 'existing', min: 0, max: 20, color: '#123456' },
    ]);

    await wrapper.setProps({
      fields: [{ name: 'value', type: 'number', valueTypes: ['number', 'boolean'] }],
      getFieldObservations: undefined,
    });
    await generate();
    expect(wrapper.get('[role="alert"]').text()).toContain('all valid values to be numeric');
    expect(wrapper.findAll('input[name^="rangeMin-"]')).toHaveLength(1);
    await wrapper.setProps({ fields: [{ name: 'value', type: 'number' }] });
    await generate();
    expect(getFieldValues).toHaveBeenCalledOnce();
    expect(wrapper.findAll('input[name^="rangeMin-"]')).toHaveLength(2);
  } finally {
    wrapper.unmount();
  }
});
