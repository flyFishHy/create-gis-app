import { configError, deepFreeze, isPlainObject, validateJsonValue } from './json.js';
import { validateUIShape } from './ui-config.js';
export { normalizeUIConfig } from './ui-config.js';
import { validateLayerConfig } from './layer-config.js';
import { validateTimeConfig } from './time-config.js';
import type { GISAppConfig, LayerConfig } from '../types.js';

const normalizedLayerInputs = new WeakSet<LayerConfig>();

export function normalizeConfig(config: unknown): Readonly<GISAppConfig> {
  if (!isPlainObject(config)) {
    throw configError('Configuration must be a plain JSON object.', '$');
  }

  const seen = new WeakSet<object>();
  validateJsonValue(config, '$', seen);
  const clone = JSON.parse(JSON.stringify(config)) as GISAppConfig;
  validateGISShape(clone);
  const normalized = deepFreeze(clone);
  for (const layer of normalized.layers ?? []) {
    normalizedLayerInputs.add(layer);
  }
  return normalized;
}

export function normalizeLayerInput(input: LayerConfig): LayerConfig {
  if (normalizedLayerInputs.has(input)) {
    return input;
  }
  validateJsonValue(input, 'layer', new WeakSet(), true);
  const layer = JSON.parse(JSON.stringify(input)) as LayerConfig;
  validateLayerConfig(layer, 'layer');
  return deepFreeze(layer);
}

function validateGISShape(config: Record<string, unknown>): void {
  if (config.version !== undefined && typeof config.version !== 'string') {
    throw configError('version must be a string.', 'version');
  }
  if (config.title !== undefined) {
    if (
      !isPlainObject(config.title) ||
      typeof config.title.content !== 'string' ||
      (config.title.icon !== undefined && typeof config.title.icon !== 'string')
    ) {
      throw configError('title must contain string content and an optional string icon.', 'title');
    }
    if (config.title.subtitle !== undefined && typeof config.title.subtitle !== 'string') {
      throw configError('title.subtitle must be a string.', 'title.subtitle');
    }
  }

  if (config.map !== undefined) {
    if (!isPlainObject(config.map)) {
      throw configError('map must be an object.', 'map');
    }
    const map = config.map;
    if (map.projection !== undefined && typeof map.projection !== 'string') {
      throw configError('map.projection must be a string.', 'map.projection');
    }
    if (
      map.center !== undefined &&
      (!Array.isArray(map.center) ||
        map.center.length !== 2 ||
        map.center.some((part) => typeof part !== 'number'))
    ) {
      throw configError('map.center must contain exactly two numbers.', 'map.center');
    }
    for (const field of ['zoom', 'minZoom', 'maxZoom']) {
      if (map[field] !== undefined && typeof map[field] !== 'number') {
        throw configError(`map.${field} must be a number.`, `map.${field}`);
      }
    }
  }

  if (config.layers !== undefined && !Array.isArray(config.layers)) {
    throw configError('layers must be an array.', 'layers');
  }
  if (config.ui !== undefined) {
    validateUIShape(config.ui);
  }
  if (config.tools !== undefined) {
    if (!isPlainObject(config.tools)) {
      throw configError('tools must be an object.', 'tools');
    }
    for (const [kind, keys] of [
      ['draw', ['point', 'line', 'polygon']],
      ['measure', ['distance', 'area']],
    ] as const) {
      const tool = config.tools[kind];
      if (tool === undefined) {
        continue;
      }
      const path = `tools.${kind}`;
      if (!isPlainObject(tool)) {
        throw configError(`${path} must be an object.`, path);
      }
      if (tool.targets === undefined) {
        continue;
      }
      if (!isPlainObject(tool.targets)) {
        throw configError('targets must be an object.', `${path}.targets`);
      }
      for (const [key, value] of Object.entries(tool.targets)) {
        if (
          !(keys as readonly string[]).includes(key) ||
          typeof value !== 'string' ||
          !value.trim()
        ) {
          throw configError(
            'Expected a supported tool target and a non-empty layer ID.',
            `${path}.targets.${key}`
          );
        }
      }
    }
  }

  if (config.time !== undefined) {
    validateTimeConfig(config.time);
  }

  const declarations = validateDataSources(config.data);
  if (Array.isArray(config.layers)) {
    const ids = new Set<string>();
    config.layers.forEach((item, index) =>
      validateLayerConfig(item, `layers[${index}]`, ids, declarations)
    );
  }
}

function validateDataSources(data: unknown): Record<string, unknown> {
  if (data !== undefined) {
    if (!isPlainObject(data)) {
      throw configError('data must be an object keyed by data source id.', 'data');
    }
    for (const [id, source] of Object.entries(data)) {
      const path = `data.${id}`;
      if (!isPlainObject(source)) {
        throw configError('Data source must be an object.', path);
      }
      if (source.type !== 'url' && source.type !== 'inline') {
        throw configError('Data source type must be "url" or "inline".', `${path}.type`);
      }
      if (source.type === 'url' && (typeof source.url !== 'string' || !source.url.trim())) {
        throw configError('URL data source requires a non-empty url.', `${path}.url`);
      }
      if (source.type === 'inline' && source.data === undefined) {
        throw configError('Inline data source requires data.', `${path}.data`);
      }
      if (source.format !== undefined && source.format !== 'json' && source.format !== 'text') {
        throw configError('Data source format must be "json" or "text".', `${path}.format`);
      }
    }
  }
  return data ?? {};
}
