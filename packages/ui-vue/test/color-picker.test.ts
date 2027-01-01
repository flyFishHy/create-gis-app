import { expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import ColorPicker from '../src/components/color-picker/ColorPicker.vue';
import { hexToHsv, hsvToHex, parsePickerColor } from '../src/components/color-picker/color.js';
import { pickColor } from './pick-color.js';

it('applies valid colors immediately and ignores invalid input without action buttons', async () => {
  const wrapper = mount(ColorPicker, {
    props: { label: 'Fill', modelValue: '#acf8' },
    attachTo: document.body,
  });
  try {
    const trigger = wrapper.get('button');
    await trigger.trigger('click');
    const hex = document.querySelector<HTMLInputElement>('.cp input[type="text"]')!;
    expect(hex.value).toBe('#AACCFF');
    expect(document.querySelectorAll('.cp input')).toHaveLength(4);
    expect(document.querySelector<HTMLInputElement>('.cp-alpha')?.value).toBe('53');
    expect(document.querySelector('.cp input[type="range"]')?.getAttribute('aria-label')).toBe(
      'Hue'
    );
    hex.value = '#ffffff00';
    hex.dispatchEvent(new Event('input'));
    await nextTick();
    expect(hex.getAttribute('aria-invalid')).toBe('true');
    expect(document.querySelector('.cp-actions')).toBeNull();
    expect(document.querySelector('.cp [role=alert]')).not.toBeNull();
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(document.activeElement).toBe(trigger.element);
    expect(document.querySelector('.cp')).toBeNull();
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await pickColor(wrapper.element.parentNode!, 'f0a');
    expect(wrapper.emitted('update:modelValue')).toEqual([['#ff00aa88']]);
    await trigger.trigger('click');
    document.querySelector<HTMLButtonElement>('.cp-presets button')?.click();
    await nextTick();
    expect(document.querySelector<HTMLInputElement>('.cp input[type="text"]')?.value).toBe(
      '#EF4444'
    );
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(document.querySelector('.cp')).toBeNull();
    expect(wrapper.emitted('update:modelValue')).toEqual([['#ff00aa88'], ['#ef444488']]);
    await trigger.trigger('click');
    await wrapper.setProps({ disabled: true });
    expect(document.querySelector('.cp')).toBeNull();
    expect(trigger.attributes('disabled')).toBeDefined();
  } finally {
    wrapper.unmount();
  }
});

it('retains embedded alpha when changing the color', async () => {
  const wrapper = mount(ColorPicker, {
    props: { label: 'Fill', modelValue: '#ffffff66' },
    attachTo: document.body,
  });
  try {
    await wrapper.get('button').trigger('click');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await pickColor(wrapper.element.parentNode!, '#123');
    expect(wrapper.emitted('update:modelValue')).toEqual([['#11223366']]);
  } finally {
    wrapper.unmount();
  }
});

it('keeps editing after parent updates and restores the exact start value on reset or Escape', async () => {
  const wrapper = mount(ColorPicker, {
    props: { label: 'Line', modelValue: '#1234' },
    attachTo: document.body,
  });
  try {
    await wrapper.get('button').trigger('click');
    const input = document.querySelector<HTMLInputElement>('.cp [aria-label=HEX]')!;
    input.value = 'abcdef';
    input.dispatchEvent(new Event('input'));
    expect(wrapper.emitted('update:modelValue')).toEqual([['#abcdef44']]);
    await wrapper.setProps({ modelValue: '#abcdef44' });
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe('abcdef');
    document.querySelector<HTMLButtonElement>('.cp-reset')!.click();
    await wrapper.setProps({ modelValue: '#1234' });
    expect(input.value).toBe('#112233');
    document.querySelector<HTMLButtonElement>('.cp-presets button')!.click();
    await wrapper.setProps({ modelValue: '#ef444444' });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(wrapper.emitted('update:modelValue')).toEqual([
      ['#abcdef44'],
      ['#1234'],
      ['#ef444444'],
      ['#1234'],
    ]);
    expect(document.querySelector('.cp')).toBeNull();
  } finally {
    wrapper.unmount();
  }
});

it('edits opacity without losing RGB and restores the original alpha', async () => {
  const wrapper = mount(ColorPicker, {
    props: { label: 'Stroke', modelValue: '#abcdef66' },
    attachTo: document.body,
  });
  try {
    await wrapper.get('button').trigger('click');
    const slider = document.querySelector<HTMLInputElement>('.cp-alpha')!;
    const field = document.querySelector<HTMLInputElement>('.cp input[type="number"]')!;
    expect(slider.value).toBe('40');
    expect(field.value).toBe('40');
    slider.value = '0';
    slider.dispatchEvent(new Event('input'));
    await nextTick();
    expect(field.value).toBe('0');
    field.value = '101';
    field.dispatchEvent(new Event('input'));
    expect(wrapper.emitted('update:modelValue')).toEqual([['#abcdef00']]);
    field.value = '50';
    field.dispatchEvent(new Event('input'));
    await nextTick();
    expect(slider.value).toBe('50');
    slider.value = '100';
    slider.dispatchEvent(new Event('input'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(wrapper.emitted('update:modelValue')).toEqual([
      ['#abcdef00'],
      ['#abcdef80'],
      ['#abcdef'],
      ['#abcdef66'],
    ]);
  } finally {
    wrapper.unmount();
  }
});

it('reads legacy colors and round trips RGB channels through HSV', () => {
  expect(parsePickerColor('#12345678')).toEqual({ hex: '#123456', alpha: 120 / 255 });
  expect(parsePickerColor('transparent')).toEqual({ hex: '#000000', alpha: 0 });
  expect(parsePickerColor('rgba(51, 153, 204, 0.5)')).toEqual({ hex: '#3399CC', alpha: 0.5 });
  expect(hexToHsv('#777', 220).h).toBe(220);
  for (let index = 0; index < 4096; index++) {
    const hex = '#' + index.toString(16).padStart(3, '0').replace(/./g, '$&$&').toUpperCase();
    expect(hsvToHex(hexToHsv(hex))).toBe(hex);
  }
});
