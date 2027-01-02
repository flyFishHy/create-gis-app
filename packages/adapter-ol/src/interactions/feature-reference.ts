import Feature, { type FeatureLike } from 'ol/Feature.js';
import type VectorSource from 'ol/source/Vector.js';
import { getUid } from 'ol/util.js';
import type { FeatureReference } from '@gis-kit/gis-core';

/** Private bridge for vector layers that resolve or recheck hits themselves. */
export const featureReferenceKey = 'gisFeatureReference';
export type FeatureReferenceResolver = (feature: Feature) => FeatureReference | undefined;

// The picker passes the same properties object through choice confirmation.
// Committed selections get a fresh snapshot and remain valid as the point moves.
const pickPositions = new WeakMap<object, symbol>();
const currentPosition = new WeakMap<Feature, symbol>();

export function trackHit(feature: Feature, layerId: string): FeatureReference {
  const hit = describeFeature(feature, layerId);
  const token = currentPosition.get(feature) ?? Symbol();
  currentPosition.set(feature, token);
  pickPositions.set(hit.properties!, token);
  return hit;
}

export function invalidateTrackHits(feature: Feature) {
  currentPosition.delete(feature);
}

export function isCurrentHit(feature: Feature, reference: FeatureReference): boolean {
  const token = reference.properties && pickPositions.get(reference.properties);
  return token === undefined || token === currentPosition.get(feature);
}

export function describeFeature(feature: FeatureLike, layerId: string): FeatureReference {
  const properties = { ...feature.getProperties() };
  if (feature instanceof Feature) {
    delete properties[feature.getGeometryName()];
    return {
      layerId,
      id: feature.getId(),
      featureKey: getUid(feature),
      geometryType: feature.getGeometry()?.getType(),
      properties,
    };
  }
  return { layerId, id: feature.getId(), geometryType: feature.getType(), properties };
}

export function findVectorFeature(
  source: VectorSource<FeatureLike> | null,
  reference: FeatureReference
): Feature | undefined {
  const { featureKey, id } = reference;
  const feature =
    featureKey !== undefined
      ? source?.getFeatureByUid(featureKey)
      : id === undefined
        ? undefined
        : source?.getFeatureById(id);
  return feature instanceof Feature ? feature : undefined;
}
