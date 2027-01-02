import type {
  AppContext,
  DataSet,
  JsonValue,
  LayerTimeDimension,
  LayerTimeFilter,
  ResourceScope,
} from '@gis-kit/gis-core';
import type Feature from 'ol/Feature.js';
import type GeoJSON from 'ol/format/GeoJSON.js';
import type VectorSource from 'ol/source/Vector.js';
import { runCleanups } from '../../lifecycle/run-cleanups.js';

// Native source events run synchronously even while Runtime is staging a data change.
const replacing = new WeakSet<VectorSource>();

export function isReplacingVectorData(source: VectorSource): boolean {
  return replacing.has(source);
}

export function protectReplacement(source: VectorSource) {
  replacing.add(source);
  return () => replacing.delete(source);
}

interface VectorDataBinding {
  context: Pick<AppContext, 'layers' | 'interactions'>;
  layerId: string;
  dataSet: DataSet<JsonValue>;
  vectorSource: VectorSource;
  format: GeoJSON;
  time: {
    getTimeDimensions(): readonly LayerTimeDimension[];
    getTimeFilter(): LayerTimeFilter | undefined;
    setTimeFilter(filter: LayerTimeFilter | undefined): void;
  };
  resources: ResourceScope;
}

export function replaceFeatures(source: VectorSource, features: Feature[]): void {
  source.clear();
  source.addFeatures(features);
}

export function clearObsoleteSelection(
  context: VectorDataBinding['context'],
  layerId: string
): void {
  const selected = context.interactions.getSelection();
  if (selected?.layerId === layerId && (!selected.source || selected.source === 'layer')) {
    context.interactions.clearSelection();
  }
}

export function bindVectorData(binding: VectorDataBinding): void {
  const { context, layerId, dataSet, vectorSource, format, time, resources } = binding;
  if (!dataSet.registerUpdateParticipant) {
    throw new Error('GeoJSON requires transactional dataset updates.');
  }
  resources.add(
    dataSet.registerUpdateParticipant((data) => {
      const next = format.readFeatures(data as Record<string, unknown>);
      const previous = vectorSource.getFeatures();
      const previousFilter = time.getTimeFilter();
      const change = context.layers.get(layerId)?.beginDataChange?.();
      return {
        apply() {
          replacing.add(vectorSource);
          replaceFeatures(vectorSource, next);
          if (
            previousFilter &&
            !time.getTimeDimensions().some(({ field }) => field === previousFilter.field)
          ) {
            time.setTimeFilter(undefined);
          }
        },
        rollback() {
          const errors = runCleanups([
            () => replaceFeatures(vectorSource, previous),
            () => time.setTimeFilter(previousFilter),
          ]);
          if (errors.length) {
            throw new AggregateError(
              errors,
              'Could not restore the previous GeoJSON features and filter.'
            );
          }
        },
        afterCommit() {
          change?.commit();
          clearObsoleteSelection(context, layerId);
        },
        dispose() {
          replacing.delete(vectorSource);
          change?.dispose();
        },
      };
    })
  );
}
