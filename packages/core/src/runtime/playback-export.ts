import { isPlainObject } from '../config/json.js';
import { configExportError, exportInlineSource } from '../layers/layer-config-export.js';
import type {
  DataService,
  DataSourceConfig,
  ExportLayerConfigOptions,
  GISAppConfig,
  JsonValue,
  LayerConfig,
  TimeState,
} from '../types.js';

function playbackRefs(layers: readonly LayerConfig[], refs = new Map<string, string>()) {
  for (const layer of layers) {
    if (layer.children) {
      playbackRefs(layer.children, refs);
    }
    if (layer.timeAxis) {
      refs.set(layer.timeAxis.source.key, `layers.${layer.id}.timeAxis.source.key`);
      if (
        isPlainObject(layer.source) &&
        layer.source.type === 'ref' &&
        typeof layer.source.key === 'string'
      ) {
        refs.set(layer.source.key, `layers.${layer.id}.source.key`);
      }
    }
  }
  return refs;
}

export function playbackExport(
  config: GISAppConfig,
  layers: readonly LayerConfig[],
  service: DataService,
  state: TimeState,
  options: ExportLayerConfigOptions
) {
  const refs = playbackRefs(layers);
  const live = new Map<string, DataSourceConfig>();
  for (const [key, path] of refs) {
    if (options.dataPolicy !== 'inline-live') {
      if (!config.data || !Object.hasOwn(config.data, key)) {
        throw configExportError(
          'undeclared-ref',
          path,
          'Runtime data requires the inline-live export policy.'
        );
      }
      continue;
    }
    const source = service.get<JsonValue>(key);
    if (source?.status !== 'ready' || source.data === undefined) {
      throw configExportError(
        'inline-source-unavailable',
        path,
        'Referenced playback data is not ready.'
      );
    }
    live.set(
      key,
      Object.freeze({ type: 'inline', data: exportInlineSource(source.data, `data.${key}.data`) })
    );
  }
  const data = live.size
    ? Object.freeze({ ...config.data, ...Object.fromEntries(live) })
    : config.data;
  const time =
    config.time || refs.size
      ? Object.freeze({
          ...(config.time?.range ? { range: config.time.range } : {}),
          ...(state.currentTime === null ? {} : { currentTime: state.currentTime }),
          speed: state.speed,
          loop: state.loop,
          autoPlay: false,
        })
      : undefined;
  return { ...(data === undefined ? {} : { data }), ...(time ? { time } : {}) };
}
