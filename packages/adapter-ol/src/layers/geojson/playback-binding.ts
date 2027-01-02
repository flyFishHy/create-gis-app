import { GISRuntimeError } from '@gis-kit/gis-core';
import type {
  AppContext,
  DataSet,
  JsonValue,
  LayerTimeAxis,
  ResourceScope,
} from '@gis-kit/gis-core';
import {
  compileSeries,
  createCursor,
  TemporalError,
  type EntityId,
  type XY,
} from '@gis-kit/temporal-core';
import Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';
import type GeoJSON from 'ol/format/GeoJSON.js';
import type Projection from 'ol/proj/Projection.js';
import { transform } from 'ol/proj.js';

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

const mercatorLatitude = 85.05112878;

function validTrackPoint(geometry: Record<string, unknown>, mercator: boolean) {
  const xy = geometry.coordinates;
  return (
    geometry.type === 'Point' &&
    Array.isArray(xy) &&
    xy.length === 2 &&
    xy.every(Number.isFinite) &&
    Math.abs(xy[0]) <= 180 &&
    Math.abs(xy[1]) <= (mercator ? mercatorLatitude : 90)
  );
}

// Inspect the original collection before VectorSource can discard duplicate IDs.
function spatialKeys(
  data: DataSet<JsonValue>,
  layerId: string,
  field: string,
  moving: boolean,
  mercator: boolean
): EntityId[] {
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
    if (moving && !validTrackPoint(item.geometry, mercator)) {
      throw bindingError(layerId, data.id, 'invalid-track-point', { row, field: 'geometry' });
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

function compileRows(
  rows: DataSet<JsonValue>,
  layerId: string,
  axis: LayerTimeAxis,
  mercator: boolean
) {
  const { joinField, timeField, timeFormat, fields, linearFields, position, positionProjection } =
    axis;
  const recordField = typeof joinField === 'string' ? joinField : joinField.recordField;
  try {
    const compiled = compileSeries(rows.data, {
      recordField,
      timeField,
      timeFormat,
      fields,
      linearFields,
      position,
      positionProjection,
    });
    // Validate every original latitude, including overwritten samples, before attaching the layer.
    if (position && positionProjection !== 'EPSG:3857' && mercator && Array.isArray(rows.data)) {
      const field = typeof position === 'string' ? position : position.y;
      rows.data.forEach((row, index) => {
        const value = record(row) ? row[field] : undefined;
        const latitude = Array.isArray(value) ? value[1] : value;
        if (typeof latitude === 'number' && Math.abs(latitude) > mercatorLatitude) {
          throw new TemporalError('latitude-out-of-range', field, index);
        }
      });
    }
    return compiled;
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

function syntheticPoint(field: string, id: EntityId) {
  const feature = new Feature();
  feature.set(field, id, true);
  // OL indexes IDs as object keys. Escape numeric strings and reserved keys without changing joins.
  const escape =
    typeof id === 'string' &&
    (id.startsWith('s:') || id in Object.prototype || String(Number(id)) === id);
  feature.setId(escape ? 's:' + id : id);
  return feature;
}

export function bindPlayback(options: {
  context: AppContext;
  layerId: string;
  axis: LayerTimeAxis;
  spatial?: DataSet<JsonValue>;
  projection: Projection;
  format: GeoJSON;
  resources: ResourceScope;
}) {
  const { context, layerId, axis, spatial, format, resources, projection } = options;
  const rows = namedSource(context, axis.source.key, layerId);
  if (spatial) {
    retain(context, spatial, layerId, resources);
  }
  retain(context, rows, layerId, resources);
  const featureField =
    typeof axis.joinField === 'string' ? axis.joinField : axis.joinField.featureField;
  const mercator = projection.getCode() === 'EPSG:3857';
  const compiled = compileRows(rows, layerId, axis, mercator);
  const keys = spatial
    ? spatialKeys(spatial, layerId, featureField, !!axis.position, mercator)
    : [...compiled.entities.keys()];
  const features = spatial
    ? format.readFeatures(spatial.data as Record<string, unknown>)
    : keys.map((id) => syntheticPoint(featureField, id));
  const matches = new Map<EntityId, Feature>();
  const baseline = new Map<Feature, Readonly<Record<string, unknown>>>();
  const coordinates = new Map<Feature, number[]>();
  features.forEach((feature, row) => {
    const key = keys[row];
    if (compiled.entities.has(key)) {
      matches.set(key, feature);
      const properties = feature.getProperties();
      delete properties[feature.getGeometryName()];
      baseline.set(feature, properties);
      if (axis.position && spatial) {
        const point = feature.getGeometry();
        if (!(point instanceof Point) || !point.getCoordinates().every(Number.isFinite)) {
          throw bindingError(layerId, spatial.id, 'invalid-track-point', {
            row,
            field: 'geometry',
          });
        }
        coordinates.set(feature, point.getCoordinates());
      }
    }
  });
  return {
    features,
    matches,
    baseline,
    coordinates,
    project(xy: XY) {
      const result = transform([...xy], axis.positionProjection ?? 'EPSG:4326', projection);
      if (!result.every(Number.isFinite)) {
        throw new Error('Invalid projected playback coordinate');
      }
      return result;
    },
    featureField,
    extent: compiled.extent,
    diagnostics: {
      ...compiled.diagnostics,
      unmatchedEntities: compiled.entities.size - matches.size,
      unmatchedFeatures: features.length - matches.size,
    },
    cursor: createCursor(compiled, {
      sampling: axis.sampling,
      interpolation: axis.interpolation,
      linearFields: axis.linearFields,
      maxGapMs: axis.maxGapMs,
    }),
  };
}

export type PlaybackBinding = ReturnType<typeof bindPlayback>;
