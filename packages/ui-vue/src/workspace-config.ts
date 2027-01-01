import { parseGISAppConfig } from '@gis-kit/gis-core';
import type {
  AppState,
  ExportLayerConfigOptions,
  GISApp,
  GISAppConfig,
  LayerConfig,
  LayerInstance,
  UIConfig,
} from '@gis-kit/gis-core';

export interface WorkspaceConfigOptions extends ExportLayerConfigOptions {
  readonly mode?: 'initial-config-only' | 'runtime-scene';
}

const initialLayers = new WeakMap<GISApp, WeakSet<LayerInstance>>();
const loadedImports = new Map<string, string>();

export function rememberWorkspaceLayers(app: GISApp): void {
  initialLayers.set(app, new WeakSet(app.layers.list()));
}

export function workspacePreferences(
  extensions: ReturnType<AppState['snapshot']>['extensions']
): Pick<UIConfig, 'theme' | 'locale' | 'layout'> | undefined {
  const ui = extensions['vue-ui'];
  if (ui && typeof ui === 'object' && !Array.isArray(ui)) {
    const { theme, locale, layout } = ui as Pick<UIConfig, 'theme' | 'locale' | 'layout'>;
    return {
      ...(theme === undefined ? {} : { theme }),
      ...(locale === undefined ? {} : { locale }),
      ...(layout === undefined ? {} : { layout }),
    };
  }
}

/** Export the current UI preferences and the live settings of configured layers. */
export function captureWorkspaceConfig(
  app: GISApp,
  options: WorkspaceConfigOptions = {}
): Readonly<GISAppConfig> {
  const snapshot = app.context.state.snapshot();
  const savedUI = workspacePreferences(snapshot.extensions);
  if (options.mode === 'runtime-scene') {
    const scene = app.exportScene(options);
    return savedUI
      ? Object.freeze({ ...scene, ui: Object.freeze({ ...scene.ui, ...savedUI }) })
      : scene;
  }
  return captureInitialConfig(app, snapshot, savedUI);
}

function captureInitialConfig(
  app: GISApp,
  snapshot: ReturnType<AppState['snapshot']>,
  savedUI: ReturnType<typeof workspacePreferences>
) {
  const base = app.config ?? {};
  const layers = new Map(snapshot.layers.map((layer) => [layer.id, layer]));
  const initial = initialLayers.get(app);
  function capture(config: LayerConfig, parentId: string | null): LayerConfig[] {
    const layer = layers.get(config.id);
    if (layer?.status !== 'ready' || layer.type !== config.type || layer.parentId !== parentId) {
      return [];
    }
    if (initial) {
      const instance = app.layers.get(config.id);
      if (!instance || !initial.has(instance)) {
        return [];
      }
    }
    const {
      legend: _legend,
      legends: _legends,
      activeLegendId: _activeLegendId,
      defaultLegendId: _defaultLegendId,
      style: _style,
      highlightStyle: _highlightStyle,
      children: _children,
      zIndex: _order,
      ...original
    } = config;
    const children = config.children?.flatMap((child) => capture(child, config.id));
    if (layer.type === 'GROUP' && !children?.length) {
      return [];
    }
    const { opacity } = layer.metadata;
    return [
      {
        ...original,
        title: layer.title ?? config.title,
        visible: layer.ownVisible,
        ...(children ? { children } : { zIndex: layer.zIndex }),
        ...(layer.legends.length || config.legends || config.legend
          ? {
              legends: layer.legends,
              activeLegendId: layer.activeLegendId,
              defaultLegendId: layer.defaultLegendId,
            }
          : {}),
        ...(layer.highlightStyle ? { highlightStyle: layer.highlightStyle } : {}),
        ...(layer.style ? { style: layer.style } : {}),
        ...(typeof opacity === 'number' ? { options: { ...config.options, opacity } } : {}),
      },
    ];
  }
  return parseGISAppConfig(
    JSON.parse(
      JSON.stringify({
        ...base,
        ...(base.layers ? { layers: base.layers.flatMap((layer) => capture(layer, null)) } : {}),
        ...(savedUI ? { ui: { ...base.ui, ...savedUI } } : {}),
      })
    )
  );
}

export function browserWorkspaceOptions(options?: WorkspaceConfigOptions): WorkspaceConfigOptions {
  return options?.mode === 'runtime-scene' && typeof document !== 'undefined'
    ? { baseUrl: document.baseURI, ...options }
    : (options ?? {});
}

export function stageWorkspaceImport(storageKey: string, config: Readonly<GISAppConfig>): void {
  sessionStorage.setItem(`${storageKey}:pending-import`, JSON.stringify(config));
}

export function isLoadedWorkspaceImport(storageKey: string, config: GISApp['config']): boolean {
  const pending = loadedImports.get(storageKey);
  return pending !== undefined && pending === JSON.stringify(config);
}

/** Promote a staged import only after the same configuration has mounted. */
export function commitWorkspaceImport(storageKey: string, config: GISApp['config']): void {
  if (isLoadedWorkspaceImport(storageKey, config)) {
    const pending = loadedImports.get(storageKey)!;
    loadedImports.delete(storageKey);
    localStorage.setItem(storageKey, pending);
  }
}

/** Before init, restore a validated browser-local configuration when available. */
export function loadWorkspaceConfig(
  storageKey: string,
  fallback: Readonly<GISAppConfig>
): Readonly<GISAppConfig> {
  loadedImports.delete(storageKey);
  try {
    const key = `${storageKey}:pending-import`;
    const pending = sessionStorage.getItem(key);
    if (pending !== null) {
      sessionStorage.removeItem(key);
      const config = parseGISAppConfig(JSON.parse(pending));
      loadedImports.set(storageKey, JSON.stringify(config));
      return config;
    }
  } catch {
    /* Continue with the last saved workspace if the pending import is unusable. */
  }
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      return parseGISAppConfig(JSON.parse(saved));
    }
  } catch {
    /* Use the application defaults if storage is unavailable or invalid. */
  }
  return fallback;
}
