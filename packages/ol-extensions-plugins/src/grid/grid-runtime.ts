import { prepareHighlight } from '../highlight-style.js';
import { createOLLayerHandle, useOLMap } from '@gis-kit/adapter-ol';
import type {
  AppContext,
  GISApp,
  LayerConfig,
  LayerCreationContext,
  LayerTypeDefinition,
  ResourceScope,
} from '@gis-kit/gis-core';
import { GridWebGLLayer } from '@gis-kit/ol-extensions';
import { SpatialAnalysisError } from '@gis-kit/spatial-analysis';
import { bindGridSelection, gridCapabilities } from './grid-capabilities.js';
import { invalidGridConfig, readGridConfig } from './grid-config.js';
import { runtimeGridBase, runtimeGridLegend } from './grid-style.js';
import { createGridStyleUpdate } from './grid-style-update.js';

interface Registration {
  app: GISApp;
  resources: ResourceScope;
  loadTimeoutMs: number;
}

function gridFields(config: ReturnType<typeof readGridConfig>): string[] {
  return ['pointCount', ...(config.settings.metrics?.map(({ id }) => id) ?? [])];
}

function ownLayer(layer: GridWebGLLayer) {
  let stop: (() => void) | undefined;
  let disposed = false;
  return {
    bind(app: GISApp, id: string) {
      stop = bindGridSelection(app, id, layer);
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      const errors: unknown[] = [];
      for (const release of [stop, () => layer.dispose()]) {
        try {
          release?.();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) {
        throw new AggregateError(errors, 'Could not release grid layer resources.');
      }
    },
  };
}

function failCreation(dispose: () => void, cause: unknown): never {
  try {
    dispose();
  } catch (error) {
    throw new AggregateError([error], 'Could not clean up the grid layer.', { cause });
  }
  throw cause;
}

function gridMap(app: GISApp) {
  const map = useOLMap(app);
  if (map.getView().getProjection().getCode() !== 'EPSG:3857') {
    invalidGridConfig('map.view.projection', 'Grid layers require an EPSG:3857 map view.');
  }
  return map;
}

function metadataForGrid(handle: ReturnType<typeof createOLLayerHandle>, layer: GridWebGLLayer) {
  const metadata = handle.getMetadata;
  handle.getMetadata = () => ({ ...metadata?.(), styleGeometry: 'area', ...layer.getDataStats() });
  return handle;
}

async function loadGrid(
  layer: GridWebGLLayer,
  { input, settings }: ReturnType<typeof readGridConfig>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<void> {
  const deadline = new AbortController();
  const active = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  const timer = setTimeout(() => {
    deadline.abort(
      new SpatialAnalysisError('TIMEOUT', 'Grid layer creation exceeded its deadline')
    );
  }, timeoutMs);
  try {
    await layer.setData(input, settings, { signal: active, timeoutMs });
    active.throwIfAborted();
  } finally {
    clearTimeout(timer);
  }
}

async function createGridHandle(
  { app, resources, loadTimeoutMs }: Registration,
  context: AppContext,
  config: LayerConfig,
  creation?: LayerCreationContext
) {
  const normalized = readGridConfig(config);
  const map = gridMap(app);
  const fields = gridFields(normalized);
  const { id, style, legend } = config;
  const signal = creation?.signal;
  signal?.throwIfAborted();
  const layer = new GridWebGLLayer({
    highlightStyle: config.highlightStyle,
    style: { ...runtimeGridBase(style), legend: runtimeGridLegend(legend, fields) },
  });
  const owner = ownLayer(layer);
  let unregister: (() => void) | undefined;
  try {
    unregister = (creation?.resources ?? resources).add(owner.dispose);
    await loadGrid(layer, normalized, loadTimeoutMs, signal);
    signal?.throwIfAborted();
    const styling = createGridStyleUpdate(layer, { fields, style, legend });
    owner.bind(app, id);
    const handle = createOLLayerHandle(
      context,
      layer,
      { ...config, options: normalized.commonOptions },
      {
        dispose: owner.dispose,
        prepareHighlight: prepareHighlight(layer, config.highlightStyle),
        applyStyleAsync: styling.applyStyleAsync,
        capabilities: gridCapabilities({ layer, map, id, ...styling }),
      }
    );
    return metadataForGrid(handle, layer);
  } catch (cause) {
    return failCreation(owner.dispose, signal?.reason ?? cause);
  } finally {
    unregister?.();
  }
}

export function createGridDefinition(registration: Registration): LayerTypeDefinition {
  return {
    normalize(config) {
      const fields = gridFields(readGridConfig(config));
      runtimeGridBase(config.style);
      runtimeGridLegend(config.legend, fields);
      for (const legend of config.legends ?? []) {
        runtimeGridLegend(legend, fields);
      }
      return config;
    },
    create: (context, config, creation) =>
      createGridHandle(registration, context, config, creation),
  };
}
