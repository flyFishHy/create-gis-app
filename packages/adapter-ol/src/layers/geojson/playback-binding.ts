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
  type CompiledSeries,
  type EntityId,
  type XY,
} from '@gis-kit/temporal-core';
import Feature from 'ol/Feature.js';
import Point from 'ol/geom/Point.js';
import type GeoJSON from 'ol/format/GeoJSON.js';
import type Projection from 'ol/proj/Projection.js';
import { transform } from 'ol/proj.js';

import { connectIndex, indexKey } from './playback-index.js';
import { prepareReplacement, type PlaybackTarget } from './playback-data.js';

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
  data: Pick<DataSet<JsonValue>, 'id' | 'data'>,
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
  rows: Pick<DataSet<JsonValue>, 'id' | 'data'>,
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

interface PlaybackOptions {
  context: AppContext;
  layerId: string;
  axis: LayerTimeAxis;
  spatial?: DataSet<JsonValue>;
  projection: Projection;
  format: GeoJSON;
  resources: ResourceScope;
}

function createFeatures(
  options: PlaybackOptions,
  compiled: CompiledSeries,
  input?: JsonValue,
  previous?: Pick<WorkingSet, 'baseline' | 'matches'>
) {
  const { layerId, axis, projection, format } = options;
  const spatial = options.spatial && { id: options.spatial.id, data: input };
  const featureField =
    typeof axis.joinField === 'string' ? axis.joinField : axis.joinField.featureField;
  const mercator = projection.getCode() === 'EPSG:3857';
  const keys = spatial
    ? spatialKeys(spatial, layerId, featureField, !!axis.position, mercator)
    : [...compiled.entities.keys()];
  const features = spatial
    ? format.readFeatures(spatial.data as Record<string, unknown>)
    : keys.map((id) => previous?.matches.get(id) ?? syntheticPoint(featureField, id));
  const matches = new Map<EntityId, Feature>();
  const baseline = new Map<Feature, Readonly<Record<string, unknown>>>();
  const coordinates = new Map<Feature, number[]>();
  features.forEach((feature, row) => {
    const key = keys[row];
    matches.set(key, feature);
    const original = previous?.baseline.get(feature);
    if (original) {
      baseline.set(feature, original);
      return;
    }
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
  });
  return { features, matches, baseline, coordinates };
}

interface WorkingSet {
  features: Feature[];
  matches: Map<EntityId, Feature>;
  baseline: Map<Feature, Readonly<Record<string, unknown>>>;
  coordinates: Map<Feature, number[]>;
}

function createBinding(options: PlaybackOptions, compiled: CompiledSeries, features: WorkingSet) {
  const { axis, projection } = options;
  const featureField =
    typeof axis.joinField === 'string' ? axis.joinField : axis.joinField.featureField;
  let matched = 0;
  for (const id of features.matches.keys()) {
    if (compiled.entities.has(id)) {
      matched++;
    }
  }
  return {
    features: features.features,
    matches: features.matches,
    baseline: features.baseline,
    coordinates: features.coordinates,
    compiled,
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
      unmatchedEntities: compiled.entities.size - matched,
      unmatchedFeatures: features.features.length - matched,
    },
    cursor: createCursor(compiled, {
      sampling: axis.sampling,
      interpolation: axis.interpolation,
      linearFields: axis.linearFields,
      maxGapMs: axis.maxGapMs,
    }),
  };
}

export type PlaybackBinding = ReturnType<typeof createBinding>;

export function bindPlayback(options: PlaybackOptions) {
  const { context, layerId, axis, spatial, projection, resources } = options;
  const rows = namedSource(context, axis.source.key, layerId);
  if (spatial) {
    retain(context, spatial, layerId, resources);
  }
  retain(context, rows, layerId, resources);
  const mercator = projection.getCode() === 'EPSG:3857';
  let target: PlaybackTarget;
  const compiled = connectIndex(
    rows,
    indexKey(axis, mercator),
    {
      compile: (data) => compileRows({ id: rows.id, data }, layerId, axis, mercator),
      prepare(series) {
        const working = spatial
          ? state.current
          : createFeatures(options, series, undefined, state.current);
        const next = createBinding(options, series, working);
        return prepareReplacement(target, state, next, spatial ? 'rows' : 'synthetic');
      },
    },
    resources
  );
  const state = {
    current: createBinding(options, compiled, createFeatures(options, compiled, spatial?.data)),
    attach(view: PlaybackTarget) {
      target = view;
      if (spatial) {
        resources.add(
          spatial.registerUpdateParticipant!((data) => {
            const series = state.current.compiled;
            const next = createBinding(options, series, createFeatures(options, series, data));
            return prepareReplacement(target, state, next, 'spatial');
          })
        );
      }
    },
  };
  return state;
}
