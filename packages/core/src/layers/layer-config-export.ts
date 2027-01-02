import { deepFreeze, isPlainObject, validateJsonValue } from '../config/json.js';
import { GISRuntimeError } from '../errors.js';
import type {
  ExportLayerConfigOptions,
  JsonValue,
  LayerConfig,
  PlaybackRef,
  LayerTimeAxis,
} from '../types.js';

const credential =
  /^(authorization|auth|proxyauthorization|cookie|setcookie|password|(?:client)?secret|(?:access|refresh|bearer|auth|xauth|xaccess|api|xapi|id|session|security)?token|(?:api|access|subscription|xapi)?key|signature|sig|x(?:amz|goog).+)$/i;
const urlProperty = /(?:url|uri|urls|uris)$/i;
const isCredential = (key: string) => credential.test(key.replace(/[-_.]/g, ''));

export function configExportError(reason: string, path: string, message: string) {
  return new GISRuntimeError({
    code: 'APP_INVALID_STATE',
    stage: 'scene-export',
    message,
    detail: { reason, path },
  });
}

function projectUrl(input: string, path: string, baseUrl?: string): string {
  let url: URL;
  try {
    url = new URL(input, baseUrl ?? 'https://scene.invalid/');
  } catch {
    throw configExportError('invalid-url', path, 'Scene contains an invalid resource URL.');
  }
  if (url.protocol === 'blob:' || url.protocol === 'javascript:') {
    throw configExportError('temporary-url', path, 'Scene contains a nonportable resource URL.');
  }
  if (url.username || url.password || [...url.searchParams.keys()].some(isCredential)) {
    throw configExportError('credentials', path, 'Scene contains resource credentials.');
  }
  if (!baseUrl || /^[\w+.-]+:/.test(input)) {
    return input;
  }
  // Preserve OpenLayers tile template tokens when resolving relative URLs.
  return url.href.replace(/%7B([^%]+)%7D/gi, '{$1}');
}

export function projectExportResources(
  value: JsonValue,
  path: string,
  options: ExportLayerConfigOptions,
  isUrl = false
): JsonValue {
  if (typeof value === 'string') {
    return isUrl || /^\s*blob:/i.test(value) ? projectUrl(value, path, options.baseUrl) : value;
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const entries = value.map((item, index) =>
      projectExportResources(item, `${path}[${index}]`, options, isUrl)
    );
    return entries.some((item, index) => item !== value[index])
      ? (Object.freeze(entries) as JsonValue)
      : value;
  }
  const entries = Object.entries(value);
  const projected = entries.map(([key, item]) => {
    const childPath = `${path}.${key}`;
    if (isCredential(key) || /^(?:request)?headers$/i.test(key.replace(/[-_]/g, ''))) {
      throw configExportError(
        'credentials',
        childPath,
        'Scene contains private request configuration.'
      );
    }
    // Inline feature data is an application payload with arbitrary attribute names.
    if (value.type === 'inline' && key === 'data') {
      return item;
    }
    return projectExportResources(item, childPath, options, urlProperty.test(key));
  });
  return projected.some((item, index) => item !== entries[index]![1])
    ? Object.freeze(Object.fromEntries(entries.map(([key], index) => [key, projected[index]!])))
    : value;
}

export function exportInlineSource(value: JsonValue, path: string) {
  validateJsonValue(value, path, new WeakSet());
  return deepFreeze(JSON.parse(JSON.stringify(value)) as JsonValue);
}

function exportReference(value: unknown, path: string): PlaybackRef {
  if (
    !isPlainObject(value) ||
    value.type !== 'ref' ||
    !Object.hasOwn(value, 'type') ||
    !Object.hasOwn(value, 'key') ||
    Object.keys(value).length !== 2 ||
    typeof value.key !== 'string' ||
    !value.key ||
    value.key.trim() !== value.key ||
    value.key.startsWith('layer:')
  ) {
    throw configExportError('invalid-ref', path, 'Expected an exact playback data reference.');
  }
  return Object.freeze({ type: 'ref', key: value.key });
}

export function exportLayerSources(
  layer: LayerConfig,
  path: string,
  options: ExportLayerConfigOptions,
  readLive: () => JsonValue | undefined
): Pick<LayerConfig, 'source' | 'timeAxis'> {
  const { source, timeAxis } = layer;
  const result: { source?: JsonValue; timeAxis?: LayerTimeAxis } = {};
  if (timeAxis) {
    if (layer.type !== 'geojson') {
      throw configExportError('invalid-ref', path, 'Only GeoJSON layers support playback.');
    }
    const { source: rows, ...channels } = timeAxis;
    const payload: unknown = channels;
    validateJsonValue(payload, path + '.timeAxis', new WeakSet());
    projectExportResources(payload, path + '.timeAxis', options);
    result.timeAxis = Object.freeze({
      ...channels,
      source: exportReference(rows, path + '.timeAxis.source'),
    });
  }
  if (source === undefined) {
    return result;
  }
  const field = path + '.source';
  if (timeAxis && isPlainObject(source) && source.type === 'ref') {
    result.source = exportReference(source, field);
  } else if (options.dataPolicy === 'inline-live') {
    const inline = readLive();
    if (inline === undefined) {
      throw configExportError(
        'inline-source-unavailable',
        path,
        `Layer "${layer.id}" cannot export its live source inline.`
      );
    }
    result.source = projectExportResources(exportInlineSource(inline, field), field, options);
  } else {
    result.source = projectExportResources(source, field, options, typeof source === 'string');
  }
  return result;
}

/** Encode the global insertion order when tree traversal would reverse a z-index tie. */
export function preserveExportStacking(
  layers: readonly LayerConfig[],
  orderedIds: Iterable<string>
): readonly LayerConfig[] {
  const flatten = (nodes: readonly LayerConfig[]): LayerConfig[] =>
    nodes.flatMap((config) => (config.children ? flatten(config.children) : [config]));
  const byZIndex = (first: LayerConfig, second: LayerConfig) => first.zIndex! - second.zIndex!;
  const rebuilt = flatten(layers).sort(byZIndex);
  const rank = new Map([...orderedIds].map((id, index) => [id, index]));
  const committed = [...rebuilt].sort(
    (first, second) => byZIndex(first, second) || rank.get(first.id)! - rank.get(second.id)!
  );
  if (committed.every((config, index) => config === rebuilt[index])) {
    return layers;
  }
  const indices = new Map(committed.map(({ id }, index) => [id, index]));
  const encode = (nodes: readonly LayerConfig[]): readonly LayerConfig[] =>
    Object.freeze(
      nodes.map((config) =>
        Object.freeze(
          config.children
            ? { ...config, children: encode(config.children) }
            : { ...config, zIndex: indices.get(config.id)! }
        )
      )
    );
  return encode(layers);
}
