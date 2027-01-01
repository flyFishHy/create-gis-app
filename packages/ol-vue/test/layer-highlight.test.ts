import { pickColor } from '../../ui-vue/test/pick-color.js';
import { expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { createGISApp } from '@gis-kit/gis-core';
import { createOLAdapter } from '../../adapter-ol/src/index.js';
import { createVueUI } from '../../ui-vue/src/vue-ui.js';

function element(host: HTMLElement, selector: string) {
  const result = host.querySelector<HTMLElement>(selector);
  if (!result) {
    throw new Error('Missing ' + selector);
  }
  return result;
}
async function click(host: HTMLElement, selector: string) {
  element(host, selector).click();
  await flushPromises();
}
async function fill(host: HTMLElement, name: string, value: string) {
  const input = element(host, 'input[name="' + name + '"]');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('Missing field');
  }
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flushPromises();
}
async function open(host: HTMLElement) {
  await click(host, 'button[aria-label="样式设置 Roads"]');
  await click(host, 'dialog button[aria-label="高亮样式"]');
}
async function exercise(host: HTMLElement) {
  await open(host);
  await fill(host, 'highlightWidth', '0');
  await click(host, 'dialog button[type="submit"]');
  expect(element(host, '.gis-ui-highlight [role="alert"]').textContent).toContain('大于零');
  await fill(host, 'highlightWidth', '5');
  await pickColor(element(host, '.gis-ui-highlight'), '#00ff00');
  await click(host, 'dialog button[aria-label="基础样式"]');
  await fill(host, 'strokeWidth', '2.5');
  await click(host, 'dialog button[type="submit"]');
}
it('saves and resets highlight in the layer style dialog', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const app = createGISApp()
    .use(createOLAdapter({ tools: false }))
    .use(createVueUI());
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await app.init({
      layers: [
        {
          id: 'roads',
          title: 'Roads',
          type: 'geojson',
          source: { type: 'inline', data: { type: 'FeatureCollection', features: [] } },
        },
      ],
    });
    await app.mount(host);
    const layer = app.layers.get('roads');
    if (!layer) {
      throw new Error('Missing roads');
    }
    const spy = vi.spyOn(layer, 'update');
    await click(host, 'button[aria-label="图层配置 Roads"]');
    await exercise(host);
    expect(spy).toHaveBeenCalledOnce();
    expect(layer.highlightStyle).toEqual({ strokeWidth: 5, strokeColor: '#00ff00' });
    expect(layer.style?.strokeWidth).toBe(2.5);
    await open(host);
    await click(host, '.gis-ui-highlight > button');
    await click(host, 'dialog button[aria-label="关闭"]');
    expect(spy).toHaveBeenCalledOnce();
    await open(host);
    await click(host, '.gis-ui-highlight > button');
    await click(host, 'dialog button[type="submit"]');
    expect(spy).toHaveBeenLastCalledWith({ expectedVersion: 1, highlightStyle: null });
    expect(layer.highlightStyle).toBeUndefined();
    expect(layer.style?.strokeWidth).toBe(2.5);
    vi.spyOn(layer, 'getHighlightProperties').mockReturnValue([]);
    await click(host, 'button[aria-label="样式设置 Roads"]');
    expect(host.querySelector('dialog button[aria-label="高亮样式"]')).toBeNull();
  } finally {
    await app.dispose();
    host.remove();
    vi.unstubAllGlobals();
  }
});
