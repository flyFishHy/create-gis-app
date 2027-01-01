import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createGISApp, parseGISAppConfig } from '@gis-kit/gis-core';
import { createOLAdapter, useOLMap } from '@gis-kit/adapter-ol';
import { captureWorkspaceConfig, createVueUI } from '@gis-kit/ui-vue';
import { pickColor } from '../../ui-vue/test/pick-color.js';
import { createOLExtensionsPlugin } from '../../ol-extensions-plugins/src/index.js';
import { migrateSectorWorkspace } from '../../../examples/basic-vue/src/migrate-sector-workspace.js';
import { prepareSectors, recolorSectors } from '../../ol-extensions/src/sector/data/prepare.js';
import type {
  PrepareRequest,
  PrepareResponse,
  SectorSnapshot,
} from '../../ol-extensions/src/sector/data/snapshot.js';

const renderer = vi.hoisted(() => ({
  stageColors: vi.fn(),
  replaceColors: vi.fn(),
  setPaint: vi.fn(),
}));
vi.mock('../../ol-extensions/src/sector/renderer.js', () => ({
  SectorRenderer: class {
    constructor() {
      Object.assign(this, renderer);
    }
    stageGeometry() {}
    replace() {}
    clearDrawnFrame() {}
    dispose() {}
  },
  highlightForRecord: () => undefined,
}));

const cells = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'cell',
      properties: { azimuth: 0, frequency: '3500' },
      geometry: { type: 'Point', coordinates: [0, 0] },
    },
  ],
};

class SectorWorker {
  private snapshot?: SectorSnapshot;
  onmessage?: (event: MessageEvent<PrepareResponse>) => void;

  postMessage(request: PrepareRequest) {
    queueMicrotask(() => {
      if (request.type === 'prepare') {
        const snapshot = prepareSectors(cells, request.config);
        this.snapshot = snapshot;
        const { records, ...geometry } = snapshot;
        this.respond({ id: request.id, records, snapshot: geometry });
      } else if (request.type === 'recolor') {
        const { records, recordOffsets, recordRows, chunks } = this.snapshot!;
        const layout = {
          recordOffsets,
          recordRows,
          chunkCounts: chunks.map(({ colors }) => colors.length / 4),
        };
        this.respond({ id: request.id, recolor: recolorSectors(records, layout, request.palette) });
      }
    });
  }
  private respond(data: PrepareResponse) {
    this.onmessage?.(new MessageEvent('message', { data }));
  }
  terminate() {}
}

const workspace = parseGISAppConfig({
  map: { center: [0, 0], zoom: 3 },
  layers: [
    {
      id: 'radio',
      title: 'Radio',
      type: 'sector-webgl',
      source: { url: './cells.geojson' },
      legends: [
        {
          id: 'original',
          type: 'category',
          items: [{ id: '3500', label: '3500', color: '#ff8800' }],
        },
        {
          id: 'backup',
          type: 'category',
          items: [{ id: '3500', label: '3500', color: '#0000ff' }],
        },
      ],
      activeLegendId: 'original',
    },
  ],
});

beforeEach(() => {
  vi.stubGlobal('Worker', SectorWorker);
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

function createApp() {
  return createGISApp()
    .use(createOLAdapter({ tools: false, controls: false, interactions: false }))
    .use(createOLExtensionsPlugin())
    .use(createVueUI({ config: { locale: 'en' } }));
}

it('migrates workspace schemes and keeps both editors in sync with the sector renderer', async () => {
  const app = createApp();
  const target = document.createElement('div');
  document.body.append(target);
  const click = (label: string) =>
    target.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click();
  const fill = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const save = async (selector: string) => {
    target.querySelector(selector)!.dispatchEvent(new Event('submit', { bubbles: true }));
    await flushPromises();
  };
  try {
    await app.init(migrateSectorWorkspace(workspace));
    await app.mount(target);
    const layer = app.layers.get('radio')!;
    expect(layer.getThematicLegendTypes?.()).toEqual(['category']);
    expect(layer.getFieldValues('frequency')).toEqual([3500]);
    expect(layer.legends.map((legend) => legend.items?.[0]?.values)).toEqual([[3500], [3500]]);
    expect(target.querySelector('.gis-ui-legend-rule path')?.getAttribute('fill')).toBe('#ff8800');

    click('Style and legend Radio');
    await nextTick();
    await pickColor(target.querySelector('.gis-ui-legend-quick-editor')!, '#00ff00');
    renderer.stageColors.mockRejectedValueOnce(new Error('Color upload failed'));
    await save('.gis-ui-legend-quick-editor');
    expect(target.querySelector('[role=alert]')?.textContent).toContain('Color upload failed');
    expect(layer.legend?.items?.[0]?.color).toBe('#ff8800');
    await save('.gis-ui-legend-quick-editor');
    expect(layer.legend?.items?.[0]?.color).toBe('#00ff00');
    expect(renderer.stageColors).toHaveBeenLastCalledWith(
      [Uint8Array.of(0, 255, 0, 255)],
      expect.any(AbortSignal)
    );

    click('Style settings Radio');
    await nextTick();
    const dialog = target.querySelector('.gis-ui-layer-style-dialog')!;
    expect(dialog.querySelector('.gis-ui-layer-style-preview path')).not.toBeNull();
    expect(dialog.querySelector('input[name=pointRadius]')).toBeNull();
    fill(dialog.querySelector('input[name=strokeWidth]')!, '3');
    await nextTick();
    await save('.gis-ui-layer-style-dialog form');
    expect(renderer.setPaint).toHaveBeenLastCalledWith(expect.objectContaining({ width: 3 }));
    expect(layer.style?.strokeWidth).toBe(3);

    await layer.update({ activeLegendId: 'backup' });
    expect(renderer.stageColors).toHaveBeenLastCalledWith(
      [Uint8Array.of(0, 0, 255, 255)],
      expect.any(AbortSignal)
    );
    await layer.update({ legend: null });
    await nextTick();
    expect(target.querySelector('.gis-ui-legend-card')).toBeNull();
    click('Style settings Radio');
    await nextTick();
    const restoreDialog = target.querySelector('.gis-ui-layer-style-dialog')!;
    const clickSetting = async (label: string) => {
      [...restoreDialog.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === label)!
        .click();
      await nextTick();
    };
    await clickSetting('Rendering & legends');
    await clickSetting('Restore original legend and style');
    expect(layer.activeLegendId).toBeNull();
    await save('.gis-ui-layer-style-dialog form');
    expect(layer.activeLegendId).toBe('original');
    expect(layer.legend?.items?.[0]?.color).toBe('#ff8800');
    expect(layer.style?.strokeWidth).toBe(1);

    const restored = createApp();
    try {
      await restored.init(migrateSectorWorkspace(captureWorkspaceConfig(app)));
      expect(restored.layers.get('radio')?.legendConfig).toEqual(layer.legendConfig);
    } finally {
      await restored.dispose();
    }
  } finally {
    await app.dispose();
    target.remove();
  }
});

it('rolls back mixed patches, rejects stale edits, and cancels a save when the layer is removed', async () => {
  const app = createApp();
  try {
    await app.init(migrateSectorWorkspace(workspace));
    const layer = app.layers.get('radio')!;
    const olLayer = useOLMap(app).getLayers().getArray()[0]!;
    const version = layer.version;
    vi.spyOn(olLayer, 'setZIndex').mockImplementationOnce(() => {
      throw new Error('Order write failed');
    });
    await expect(layer.update({ style: { strokeWidth: 4 }, zIndex: 10 })).rejects.toThrow(
      'Order write failed'
    );
    expect(layer.style?.strokeWidth).toBe(1);
    expect(renderer.setPaint).toHaveBeenLastCalledWith(expect.objectContaining({ width: 1 }));
    expect(layer.version).toBe(version);

    await layer.update({ style: { strokeWidth: 3 }, visible: false, zIndex: 8 });
    expect([olLayer.getVisible(), olLayer.getZIndex()]).toEqual([false, 8]);
    await expect(layer.update({ expectedVersion: version, style: {} })).rejects.toThrow(
      'Layer changed since editing began'
    );

    renderer.stageColors.mockImplementationOnce(
      (_colors: readonly Uint8Array[], signal: AbortSignal) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        )
    );
    const save = expect(layer.update({ activeLegendId: 'backup' })).rejects.toMatchObject({
      name: 'AbortError',
    });
    await flushPromises();
    await app.layers.remove('radio');
    await save;
    expect(app.layers.get('radio')).toBeUndefined();
  } finally {
    await app.dispose();
  }
});
