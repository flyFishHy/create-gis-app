import { GISRuntimeError } from '@gis-kit/gis-core';
import type {
  AppContext,
  DataSet,
  JsonValue,
  LayerTimeAxis,
  ResourceScope,
} from '@gis-kit/gis-core';
import { compileSeries, createCursor, TemporalError, type EntityId } from '@gis-kit/temporal-core';
import type Feature from 'ol/Feature.js';
import type GeoJSON from 'ol/format/GeoJSON.js';

const supported = new Set([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
]);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function bindingError(
  layerId: string,
  dataSetId: string,
  reason: string,
  detail: Record<string, unknown> = {},
  cause?: unknown
) {
  return new GISRuntimeError({
    code: 'CONFIG_INVALID',
    stage: 'time-bind',
    message: `Cannot bind playback for layer "${layerId}": ${reason}.`,
    detail: { layerId, dataSetId, reason, ...detail },
    cause,
  });
}

export function namedSource(context: AppContext, key: string, layerId: string): DataSet<JsonValue> {
  const data = context.data.get<JsonValue>(key);
  if (data?.status !== 'ready') {
    throw new GISRuntimeError({
      code: data ? 'APP_INVALID_STATE' : 'DATASET_NOT_FOUND',
      stage: 'time-bind',
      message: 'Playback requires a ready data source.',
      detail: { layerId, dataSetId: key },
    });
  }
  return data;
}

function retain(
  context: AppContext,
  data: DataSet<JsonValue>,
  layerId: string,
  resources: ResourceScope
) {
  if (
    namedSource(context, data.id, layerId) !== data ||
    !data.retain ||
    !data.registerUpdateParticipant
  ) {
    throw bindingError(layerId, data.id, 'invalid-playback-source');
  }
  resources.add(data.retain());
}

function validId(value: unknown): value is EntityId {
  return (
    (typeof value === 'string' && !!value.trim()) ||
    (typeof value === 'number' && Number.isSafeInteger(value))
  );
}

// Inspect the original collection before VectorSource can discard duplicate IDs.
function spatialKeys(data: DataSet<JsonValue>, layerId: string, field: string): EntityId[] {
  const input = data.data;
  if (!record(input) || input.type !== 'FeatureCollection' || !Array.isArray(input.features)) {
    throw bindingError(layerId, data.id, 'expected-feature-collection');
  }
  const keys = new Set<EntityId>();
  const ids = new Set<string>();
  return input.features.map((item: unknown, row: number) => {
    if (
      !record(item) ||
      item.type !== 'Feature' ||
      !record(item.geometry) ||
      typeof item.geometry.type !== 'string' ||
      !supported.has(item.geometry.type)
    ) {
      throw bindingError(layerId, data.id, 'unsupported-geometry', { row, field: 'geometry' });
    }
    const props = item.properties;
    const key = record(props) && Object.hasOwn(props, field) ? props[field] : undefined;
    if (!validId(key) || keys.has(key)) {
      throw bindingError(layerId, data.id, validId(key) ? 'duplicate-join' : 'invalid-join', {
        row,
        field,
      });
    }
    keys.add(key);
    if (item.id !== undefined) {
      if (ids.has(String(item.id))) {
        throw bindingError(layerId, data.id, 'duplicate-feature-id', { row, field: 'id' });
      }
      ids.add(String(item.id));
    }
    return key;
  });
}

function compileRows(rows: DataSet<JsonValue>, layerId: string, axis: LayerTimeAxis) {
  const { joinField, timeField, timeFormat, fields, linearFields } = axis;
  const recordField = typeof joinField === 'string' ? joinField : joinField.recordField;
  try {
    return compileSeries(rows.data, { recordField, timeField, timeFormat, fields, linearFields });
  } catch (cause) {
    if (cause instanceof TemporalError) {
      throw bindingError(
        layerId,
        rows.id,
        cause.reason,
        { field: cause.field, row: cause.row },
        cause
      );
    }
    throw cause;
  }
}

export function bindAttributes(options: {
  context: AppContext;
  layerId: string;
  axis: LayerTimeAxis;
  spatial: DataSet<JsonValue>;
  format: GeoJSON;
  resources: ResourceScope;
}) {
  const { context, layerId, axis, spatial, format, resources } = options;
  const rows = namedSource(context, axis.source.key, layerId);
  retain(context, spatial, layerId, resources);
  retain(context, rows, layerId, resources);
  const featureField =
    typeof axis.joinField === 'string' ? axis.joinField : axis.joinField.featureField;
  const keys = spatialKeys(spatial, layerId, featureField);
  const compiled = compileRows(rows, layerId, axis);
  const features = format.readFeatures(spatial.data as Record<string, unknown>);
  const matches = new Map<EntityId, Feature>();
  const baseline = new Map<Feature, Readonly<Record<string, unknown>>>();
  features.forEach((feature, row) => {
    const key = keys[row];
    if (compiled.entities.has(key)) {
      matches.set(key, feature);
      const properties = feature.getProperties();
      delete properties[feature.getGeometryName()];
      baseline.set(feature, properties);
    }
  });
  return {
    features,
    matches,
    baseline,
    featureField,
    extent: compiled.extent,
    diagnostics: {
      ...compiled.diagnostics,
      unmatchedEntities: compiled.entities.size - matches.size,
      unmatchedFeatures: features.length - matches.size,
    },
    cursor: createCursor(compiled, {
      sampling: axis.sampling,
      linearFields: axis.linearFields,
      maxGapMs: axis.maxGapMs,
    }),
  };
}

export type AttributeBinding = ReturnType<typeof bindAttributes>;
