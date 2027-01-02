import { ResourceScopeImpl } from '@gis-kit/gis-core';
import type { AppContext, DataSet, JsonValue, MapLayerHandle } from '@gis-kit/gis-core';
import type { ResolvedGeoJSONConfig } from '../ol-layer-config.js';
import { bindPlayback, namedSource } from './playback-binding.js';
import { preparePlaybackFrame } from './playback-frame.js';
import {
  describeFeature,
  trackHit,
  featureReferenceKey,
  type FeatureReferenceResolver,
} from '../../interactions/feature-reference.js';
import GeoJSON from 'ol/format/GeoJSON.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import type Projection from 'ol/proj/Projection.js';
import { createVectorProperties } from './vector-properties.js';
import { bindVectorData } from './vector-data-sync.js';
import { registerVectorSearch } from './vector-search.js';
import type { LayerBinding } from '../common/layer-binding.js';
import { loadOwnedDataSet } from '../common/layer-data.js';
import { createLayerHandle, createLayerOpacityCapability } from '../common/create-layer-handle.js';
import { createVectorStyling } from './vector-styling.js';

function loadSource(
  context: AppContext,
  config: ResolvedGeoJSONConfig,
  resources: ResourceScopeImpl,
  signal?: AbortSignal
) {
  const id = 'layer:' + config.id;
  const { source } = config;
  if (!source) {
    return undefined;
  }
  if (source.type === 'ref') {
    return namedSource(context, source.key, config.id);
  }
  return loadOwnedDataSet<JsonValue>(
    context.data,
    resources,
    source.type === 'inline'
      ? { id, type: 'inline', data: source.data }
      : { id, type: 'url', url: source.url },
    signal
  );
}

function createVectorModel(
  context: AppContext,
  config: ResolvedGeoJSONConfig,
  getProjection: () => Projection,
  dataSet: DataSet<JsonValue> | undefined,
  resources: ResourceScopeImpl
) {
  const projection = getProjection();
  const format = new GeoJSON({ featureProjection: projection });
  const binding = config.timeAxis
    ? bindPlayback({
        context,
        layerId: config.id,
        axis: config.timeAxis,
        spatial: dataSet,
        projection,
        format,
        resources,
      })
    : undefined;
  const features =
    binding?.current.features ?? format.readFeatures(dataSet?.data as Record<string, unknown>);
  const vectorSource = new VectorSource({ features });
  resources.add(() => vectorSource.clear(true));
  const vectorLayer = new VectorLayer({ source: vectorSource });
  const vector = createVectorStyling(vectorLayer, config);
  vector.apply();
  const properties = createVectorProperties({
    vectorSource,
    layerId: config.id,
    projection,
    getProjection,
    setTimePredicate: vector.setTimePredicate,
    resources,
    baseline: binding ? () => binding.current.baseline : undefined,
  });
  if (binding) {
    const describe = config.timeAxis?.position ? trackHit : describeFeature;
    const resolve: FeatureReferenceResolver = (feature) =>
      context.layers.get(config.id)?.visible &&
      vectorSource.hasFeature(feature) &&
      vector.matchesFeature(feature)
        ? describe(feature, config.id)
        : undefined;
    vectorLayer.set(featureReferenceKey, resolve, true);
    resources.add(() => vectorLayer.unset(featureReferenceKey, true));
  } else if (dataSet) {
    bindVectorData({
      context,
      layerId: config.id,
      dataSet,
      vectorSource,
      format,
      time: properties,
      resources,
    });
  }
  resources.add(
    registerVectorSearch(context, config, vectorSource, projection, vector.matchesFeature)
  );
  return { binding, projection, vectorSource, vectorLayer, vector, properties };
}

export async function createGeoJSONLayer(
  context: AppContext,
  config: ResolvedGeoJSONConfig,
  getProjection: () => Projection,
  signal?: AbortSignal
): Promise<LayerBinding> {
  const source = config.source;
  const resources = new ResourceScopeImpl();
  try {
    const dataSet = await loadSource(context, config, resources, signal);
    signal?.throwIfAborted();
    const { binding, projection, vectorSource, vectorLayer, vector, properties } =
      createVectorModel(context, config, getProjection, dataSet, resources);
    const base = createLayerHandle(vectorLayer, config, {
      dispose: () => resources.dispose(),
      prepareUpdate: vector.prepareUpdate,
      getInlineSource: () => dataSet && readInlineSource(dataSet),
      capabilities: {
        opacity: createLayerOpacityCapability(vectorLayer),
        styling: {
          ...vector.styling,
          thematic: true,
          getStyleDescriptor: properties.getStyleDescriptor,
        },
        legend: vector.legend,
        feature: vector.feature,
        attributes: {
          getFields: properties.getFields,
          getFieldValues: properties.getFieldValues,
          getFieldObservations: properties.getFieldObservations,
        },
        temporal: {
          getTimeDimensions: properties.getTimeDimensions,
          getTimeFilter: properties.getTimeFilter,
          setTimeFilter: properties.setTimeFilter,
        },
        location: { getDataLocation: properties.getDataLocation },
      },
    });
    const target = { context, layerId: config.id, layer: vectorLayer, properties };
    binding?.attach(target);
    const handle: MapLayerHandle = {
      ...base,
      ...(binding
        ? {
            playback: {
              getExtent: () => binding.current.extent,
              prepareFrame: (time, force) =>
                preparePlaybackFrame(target, binding.current, time, force),
            },
          }
        : {}),
      getMetadata: () => ({ ...base.getMetadata?.(), ...properties.getMetadata() }),
    };
    return {
      id: config.id,
      layer: vectorLayer,
      handle,
      writableTarget:
        !config.timeAxis && dataSet && source?.type === 'inline'
          ? {
              id: config.id,
              layer: vectorLayer,
              source: vectorSource,
              data: dataSet,
              projection,
              getStyleWriteEpoch: vector.getStyleWriteEpoch,
              matchesFeature: vector.matchesFeature,
              onFilterChange: vector.onFilterChange,
            }
          : undefined,
    };
  } catch (error) {
    try {
      await resources.dispose();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'Could not create or clean up the GeoJSON layer',
        { cause: error }
      );
    }
    throw error;
  }
}

function readInlineSource(dataSet: DataSet<JsonValue>): JsonValue | undefined {
  return dataSet.status === 'ready' && dataSet.data !== undefined
    ? { type: 'inline', data: dataSet.data }
    : undefined;
}
