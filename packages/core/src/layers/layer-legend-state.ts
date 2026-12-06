import {
  isDefaultLegend,
  normalizeLayerLegends,
  validateActiveLegendId,
  validateDefaultLegendId,
} from '../config/layer-config.js';
import { configError, isPlainObject } from '../config/json.js';
import type { LayerConfig, LayerLegend, LayerLegendEntry, LayerUpdate } from '../types.js';

export interface LayerLegendState {
  readonly legends: readonly LayerLegendEntry[];
  readonly activeLegendId: string | null;
  readonly defaultLegendId: string | null;
}

export function initialLegendState(config: LayerConfig): LayerLegendState {
  const { legend, id, legends, activeLegendId, defaultLegendId } = config;
  if (!legend) {
    return {
      legends: legends ?? Object.freeze([]),
      activeLegendId: activeLegendId ?? null,
      defaultLegendId: defaultLegendId ?? null,
    };
  }
  const entry = { ...legend, id: legend.id ?? id };
  const useAsDefault = isDefaultLegend(legend);
  return {
    legends: legends ?? normalizeLayerLegends([entry], id),
    activeLegendId: useAsDefault ? (activeLegendId ?? null) : entry.id,
    defaultLegendId: useAsDefault ? entry.id : (defaultLegendId ?? null),
  };
}

export function effectiveLegend(state: LayerLegendState): LayerLegendEntry | undefined {
  return state.legends.find(({ id }) => id === (state.activeLegendId ?? state.defaultLegendId));
}

function keepId(legends: readonly LayerLegendEntry[], selected: string | null) {
  return legends.some(({ id }) => id === selected) ? selected : null;
}

function planSchemes(
  state: LayerLegendState,
  patch: LayerUpdate,
  layerId: string
): LayerLegendState {
  const legends =
    patch.legends === undefined ? state.legends : normalizeLayerLegends(patch.legends, layerId);
  const activeLegendId =
    patch.activeLegendId === undefined
      ? keepId(legends, state.activeLegendId)
      : validateActiveLegendId(patch.activeLegendId, legends);
  const requestedDefault =
    patch.defaultLegendId === undefined
      ? keepId(legends, state.defaultLegendId)
      : patch.defaultLegendId;
  return {
    legends,
    activeLegendId,
    defaultLegendId: validateDefaultLegendId(requestedDefault, legends, activeLegendId),
  };
}

function legacyId(
  requested: string | undefined,
  currentId: string | null,
  backup: readonly LayerLegendEntry[],
  layerId: string
): string {
  if (
    currentId !== null &&
    (requested === undefined || backup.some(({ id }) => id === requested))
  ) {
    // A legacy editor can hold the ID of a previously active entry.
    return currentId;
  }
  if (requested !== undefined) {
    return requested;
  }
  const used = new Set(backup.map(({ id }) => id));
  let id = layerId;
  for (let index = 2; used.has(id); index++) {
    id = `${layerId}-${index}`;
  }
  return id;
}

function planLegacyLegend(
  state: LayerLegendState,
  legend: LayerLegend | null,
  layerId: string
): LayerLegendState {
  const currentId = state.activeLegendId ?? state.defaultLegendId;
  const replacingDefault = currentId !== null && currentId === state.defaultLegendId;
  const retainedDefault = replacingDefault ? null : state.defaultLegendId;
  const backup = state.legends.filter(({ id }) => id !== currentId);
  if (legend === null) {
    return {
      legends: Object.freeze(backup),
      activeLegendId: null,
      defaultLegendId: retainedDefault,
    };
  }
  const id = legacyId(legend.id, currentId, backup, layerId);
  const entry = { ...legend, id };
  const next =
    currentId === null
      ? [...backup, entry]
      : state.legends.map((item) => (item.id === currentId ? entry : item));
  const becomesDefault = (replacingDefault || currentId === null) && isDefaultLegend(entry);
  return {
    legends: normalizeLayerLegends(next, layerId),
    activeLegendId: becomesDefault ? null : id,
    defaultLegendId: becomesDefault ? id : retainedDefault,
  };
}

export function planLegendState(
  state: LayerLegendState,
  patch: LayerUpdate,
  layerId: string
): LayerLegendState {
  if (patch.legend === undefined) {
    return planSchemes(state, patch, layerId);
  }
  if (
    patch.legends !== undefined ||
    patch.activeLegendId !== undefined ||
    patch.defaultLegendId !== undefined
  ) {
    throw configError('Use either legend or legends with activeLegendId.', 'layer.update.legend');
  }
  return planLegacyLegend(state, patch.legend, layerId);
}

export function sameLegend(
  before: LayerLegendEntry | undefined,
  after: LayerLegendEntry | undefined
) {
  if (before === after) {
    return true;
  }
  const canonical = (value: LayerLegendEntry | undefined) =>
    JSON.stringify(value, (_key, item: unknown) =>
      isPlainObject(item)
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, item[key]])
          )
        : item
    );
  return canonical(before) === canonical(after);
}
