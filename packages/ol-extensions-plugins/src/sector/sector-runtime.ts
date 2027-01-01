import { prepareHighlight } from '../highlight-style.js';
import { createOLLayerHandle, useOLMap } from '@gis-kit/adapter-ol';
import type {
  AppContext,
  GISApp,
  LayerCapabilities,
  LayerCreationContext,
  LayerConfig,
  LayerStyle,
  LayerTypeDefinition,
  MapLocation,
  ResourceScope,
} from '@gis-kit/gis-core';
import { SectorWebGLLayer } from '@gis-kit/ol-extensions';
import type { SectorDataInput } from '@gis-kit/ol-extensions';
import type OlMap from 'ol/Map.js';
import { readSectorConfig } from './sector-config.js';
import { isSingleSymbol, toSectorBaseStyle, toSectorLegend } from './sector-style.js';
import { createSectorStyleUpdate } from './sector-style-update.js';

interface Registration {
  app: GISApp;
  resources: ResourceScope;
  loadTimeoutMs: number;
}

async function loadSectorData(
  layer: SectorWebGLLayer,
  data: SectorDataInput,
  { timeoutMs, id, signal }: { timeoutMs: number; id: string; signal?: AbortSignal }
) {
  signal?.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Sector layer "${id}" data load timed out after ${timeoutMs} ms.`)),
        timeoutMs
      );
    });
    const cancelled = new Promise<never>((_resolve, reject) => {
      abort = () => reject(signal?.reason);
      signal?.addEventListener('abort', abort, { once: true });
    });
    await Promise.race([layer.setData(data), timeout, cancelled]);
    signal?.throwIfAborted();
  } finally {
    if (abort) {
      signal?.removeEventListener('abort', abort);
    }
    clearTimeout(timer);
  }
}

function createCapabilities(ctx: {
  layer: SectorWebGLLayer;
  map: OlMap;
  frequency: string;
  location?: MapLocation;
  getStyle: () => LayerStyle | undefined;
}): Partial<LayerCapabilities> {
  const { layer, map, frequency, location, getStyle } = ctx;
  const frequencies = layer.getFrequencyValues();
  return {
    styling: {
      highlight: ['strokeColor', 'strokeWidth'],
      getStyle,
      editable: true,
      thematic: ['category'],
      getStyleDescriptor: () => ({
        symbol: 'sector',
        editableProperties: [
          'fillColor',
          'fillOpacity',
          'strokeColor',
          'strokeOpacity',
          'strokeWidth',
        ],
      }),
    },
    attributes: {
      getFields: () => [{ name: frequency, type: 'number' }],
      getFieldValues: (field) => (field === frequency ? frequencies : []),
      getFieldObservations: (field) =>
        field === frequency ? layer.getFrequencyObservations() : undefined,
    },
    feature: {
      identify({ pixel, signal }) {
        if (signal.aborted) {
          return [];
        }
        return layer.pick(map, [pixel[0], pixel[1]]).hits.map((hit) => ({
          id: hit.recordId,
          title: String(hit.recordId),
          properties: hit.properties,
        }));
      },
    },
    ...(location && { location: { getDataLocation: () => location } }),
    legend: {
      resolveLegend(legend) {
        if (!isSingleSymbol(legend)) {
          return legend;
        }
        return {
          ...legend,
          items: legend.items?.map((item) => ({ ...item, color: getStyle()?.fillColor })),
        };
      },
    },
  };
}

function bindSelection(app: GISApp, id: string, layer: SectorWebGLLayer) {
  return app.interactions.onSelect((selected) => {
    const own =
      selected && (!selected.source || selected.source === 'layer') && selected.layerId === id;
    layer.setHighlight(own ? (selected.id ?? null) : null);
  });
}

function ownLayer(layer: SectorWebGLLayer) {
  let stopSelection: (() => void) | undefined;
  let disposed = false;
  return {
    bind(app: GISApp, id: string) {
      stopSelection = bindSelection(app, id, layer);
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      const errors: unknown[] = [];
      for (const release of [stopSelection, () => layer.dispose()]) {
        try {
          release?.();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) {
        throw new AggregateError(errors, 'Could not release Sector resources.');
      }
    },
  };
}

function failCreation(id: string, dispose: () => void, cause: unknown): never {
  try {
    dispose();
  } catch (error) {
    throw new AggregateError([error], `Could not clean up Sector layer "${id}".`, { cause });
  }
  throw cause;
}

async function createSectorHandle(
  { app, resources, loadTimeoutMs }: Registration,
  context: AppContext,
  config: LayerConfig,
  creation?: LayerCreationContext
) {
  const { fields, geometry, data, location, opacity } = readSectorConfig(config);
  const map = useOLMap(app);
  if (map.getView().getProjection().getCode() !== 'EPSG:3857') {
    throw new Error('Sector layers require an EPSG:3857 map view.');
  }
  const palette = toSectorLegend(config.legend, fields.frequency);
  const layer = new SectorWebGLLayer({
    highlightStyle: config.highlightStyle,
    fields,
    geometry,
    style: { ...toSectorBaseStyle(config.style), legend: palette },
  });
  const owner = ownLayer(layer);
  let unregister: (() => void) | undefined;
  try {
    unregister = (creation?.resources ?? resources).add(owner.dispose);
    await loadSectorData(layer, data, {
      timeoutMs: loadTimeoutMs,
      id: config.id,
      signal: creation?.signal,
    });
    const { frequency } = fields;
    const { applyStyleAsync, getStyle } = createSectorStyleUpdate(
      layer,
      frequency,
      config.style,
      palette
    );
    owner.bind(app, config.id);
    const handle = createOLLayerHandle(
      context,
      layer,
      { ...config, options: opacity === undefined ? {} : { opacity } },
      {
        dispose: owner.dispose,
        prepareHighlight: prepareHighlight(layer, config.highlightStyle),
        applyStyleAsync,
        capabilities: createCapabilities({ layer, map, frequency, location, getStyle }),
      }
    );
    const getMetadata = handle.getMetadata;
    handle.getMetadata = () => ({ ...getMetadata?.(), styleGeometry: 'sector' });
    return handle;
  } catch (cause) {
    return failCreation(
      config.id,
      owner.dispose,
      creation?.signal?.aborted ? creation.signal.reason : cause
    );
  } finally {
    unregister?.();
  }
}

export function createSectorDefinition(registration: Registration): LayerTypeDefinition {
  return {
    normalize(config) {
      const { fields } = readSectorConfig(config);
      toSectorBaseStyle(config.style);
      toSectorLegend(config.legend, fields.frequency);
      return config;
    },
    create: (context, config, creation) =>
      createSectorHandle(registration, context, config, creation),
  };
}
