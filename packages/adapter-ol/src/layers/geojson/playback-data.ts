import type { AppContext, PreparedDataChange, Unsubscribe } from '@gis-kit/gis-core';
import type VectorLayer from 'ol/layer/Vector.js';
import type VectorSource from 'ol/source/Vector.js';
import { runCleanups } from '../../lifecycle/run-cleanups.js';
import type { PlaybackBinding } from './playback-binding.js';
import { preparePlaybackFrame, recheckSelection } from './playback-frame.js';
import { clearObsoleteSelection, protectReplacement, replaceFeatures } from './vector-data-sync.js';
import type { createVectorProperties } from './vector-properties.js';

export interface PlaybackTarget {
  context: AppContext;
  layerId: string;
  layer: VectorLayer;
  properties: ReturnType<typeof createVectorProperties>;
}

type Replacement = 'spatial' | 'synthetic' | 'rows';

function swap(source: VectorSource, from: PlaybackBinding, to: PlaybackBinding, kind: Replacement) {
  if (kind === 'spatial') {
    replaceFeatures(source, to.features);
  } else if (kind === 'synthetic') {
    for (const [id, feature] of from.matches) {
      if (!to.matches.has(id) && source.hasFeature(feature)) {
        source.removeFeature(feature);
      }
    }
    for (const [id, feature] of to.matches) {
      if (!from.matches.has(id) && !source.hasFeature(feature)) {
        source.addFeature(feature);
      }
    }
  }
}

export function prepareReplacement(
  target: PlaybackTarget,
  state: { current: PlaybackBinding },
  next: PlaybackBinding,
  kind: Replacement
): PreparedDataChange {
  const { layer, context, layerId, properties } = target;
  const source = layer.getSource()!;
  const previous = state.current;
  const filter = properties.getTimeFilter();
  const time = context.time?.getState().currentTime ?? null;
  const frame = preparePlaybackFrame(
    target,
    next,
    time,
    true,
    kind === 'spatial' ? undefined : previous
  );
  const instance = context.layers.get(layerId);
  let lease;
  try {
    lease = instance?.beginDataChange?.();
  } catch (error) {
    frame.dispose?.();
    throw error;
  }
  let release: Unsubscribe | undefined;
  let attempted = false;
  function install(from: PlaybackBinding, to: PlaybackBinding) {
    state.current = to;
    if (kind !== 'rows') {
      properties.invalidateProperties();
      swap(source, from, to, kind);
    }
  }
  return {
    apply() {
      release = protectReplacement(source);
      install(previous, next);
      attempted = true;
      frame.apply();
      if (
        kind !== 'rows' &&
        filter &&
        !properties.getTimeDimensions().some((item) => item.field === filter.field)
      ) {
        properties.setTimeFilter(undefined);
      }
    },
    rollback() {
      const errors = runCleanups([
        () => {
          if (attempted) {
            frame.rollback();
          }
        },
        () => install(next, previous),
        () => {
          if (filter && !properties.getTimeFilter()) {
            properties.setTimeFilter(filter);
          }
        },
      ]);
      if (errors.length) {
        throw new AggregateError(errors, 'Could not restore playback data');
      }
    },
    afterCommit() {
      release?.();
      lease?.commit();
      if (kind === 'spatial') {
        clearObsoleteSelection(context, layerId);
      }
      frame.afterCommit?.();
      if (kind === 'synthetic') {
        recheckSelection(context, layerId);
      }
    },
    dispose() {
      release?.();
      lease?.dispose();
      frame.dispose?.();
    },
  };
}
