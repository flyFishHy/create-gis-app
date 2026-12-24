import type Feature from 'ol/Feature.js';
import type { DataSet, JsonValue, MapLayerHandle } from '@gis-kit/gis-core';
import type BaseLayer from 'ol/layer/Base.js';
import type VectorLayer from 'ol/layer/Vector.js';
import type VectorSource from 'ol/source/Vector.js';
import type Projection from 'ol/proj/Projection.js';

export interface WritableVectorTarget {
  readonly id: string;
  readonly layer: VectorLayer<VectorSource>;
  readonly source: VectorSource;
  readonly data: DataSet<JsonValue>;
  readonly projection: Projection;
  matchesFeature(feature: Feature): boolean;
  onFilterChange(listener: () => void): () => void;
  getStyleWriteEpoch(): number;
}

export interface LayerBinding {
  readonly id: string;
  readonly layer: BaseLayer;
  readonly handle: MapLayerHandle;
  readonly writableTarget?: WritableVectorTarget;
}
