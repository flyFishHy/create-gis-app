import type { AppContext, PlaybackChange } from '@gis-kit/gis-core';
import type { CursorChange, EntitySample } from '@gis-kit/temporal-core';
import type Feature from 'ol/Feature.js';
import type { PlaybackTarget } from './playback-data.js';
import type { PlaybackBinding } from './playback-binding.js';
import { commitPoints, preparePoint, writePoint, type PointChange } from './playback-geometry.js';
import { runCleanups } from '../../lifecycle/run-cleanups.js';

interface Write {
  feature: Feature;
  field: string;
  before: unknown;
  after: unknown;
}

const absent = Symbol('absent property');

// A fresh cursor only emits sampled values. Reset channels that disappeared
// or have not yet started in the new table using the original static baseline.
function replacementChanges(frame: CursorChange, previous: PlaybackBinding) {
  const changes = new Map(frame.changes);
  for (const [id, entity] of previous.compiled.entities) {
    if (!previous.matches.has(id)) {
      continue;
    }
    const delta = changes.get(id);
    const attributes = new Map(delta?.attributes);
    for (const field of entity.attributes.keys()) {
      if (!attributes.has(field)) {
        attributes.set(field, undefined);
      }
    }
    const reset: EntitySample = entity.position
      ? { position: delta?.position, attributes }
      : { ...delta, attributes };
    changes.set(id, reset);
  }
  return changes;
}

function prepareWrites(
  binding: PlaybackBinding,
  changes: CursorChange['changes'],
  points: PointChange[]
): Write[] {
  const writes: Write[] = [];
  for (const [id, delta] of changes) {
    const feature = binding.matches.get(id);
    if (!feature) {
      continue;
    }
    if ('position' in delta) {
      const point = preparePoint(binding, feature, delta.position);
      if (point) {
        points.push(point);
      }
    }
    if (!delta.attributes.size) {
      continue;
    }
    const base = binding.baseline.get(feature)!;
    const current = feature.getProperties();
    for (const [field, value] of delta.attributes) {
      if (field === binding.featureField || field === feature.getGeometryName()) {
        continue;
      }
      const before = Object.hasOwn(current, field) ? current[field] : absent;
      const original = Object.hasOwn(base, field) ? base[field] : absent;
      const after = value === undefined ? original : value;
      if (before !== after) {
        writes.push({ feature, field, before, after });
      }
    }
  }
  return writes;
}

function write({ feature, field }: Write, value: unknown) {
  if (value === absent) {
    feature.unset(field, true);
  } else {
    feature.set(field, value, true);
  }
}

export function recheckSelection(context: AppContext, layerId: string) {
  const selected = context.interactions.getSelection();
  if (
    selected?.layerId === layerId &&
    (!selected.source || selected.source === 'layer') &&
    !context.layers.canSelectFeature(selected)
  ) {
    context.interactions.clearSelection();
  }
}

export function preparePlaybackFrame(
  target: PlaybackTarget,
  binding: PlaybackBinding,
  time: number | null,
  force: boolean,
  previous?: PlaybackBinding
): PlaybackChange {
  const { layer, context, layerId, properties } = target;
  const source = layer.getSource()!;
  const redraw = () => {
    properties.invalidateAttributes();
    layer.changed();
  };
  const frame = binding.cursor.prepare(time, force);
  const points: PointChange[] = [];
  let writes: Write[];
  try {
    const changes = previous ? replacementChanges(frame, previous) : frame.changes;
    writes = prepareWrites(binding, changes, points);
  } catch (cause) {
    frame.dispose();
    throw cause;
  }
  let attempted = 0;
  let moved = 0;
  return {
    apply() {
      frame.commit();
      for (const point of points) {
        moved++;
        writePoint(source, point, false);
      }
      for (const entry of writes) {
        attempted++;
        write(entry, entry.after);
      }
      if (writes.length) {
        redraw();
      }
    },
    rollback() {
      const errors = runCleanups([
        () => frame.rollback(),
        ...writes
          .slice(0, attempted)
          .reverse()
          .map((entry) => () => write(entry, entry.before)),
        ...points
          .slice(0, moved)
          .reverse()
          .map((point) => () => writePoint(source, point, true)),
        ...(attempted ? [redraw] : []),
      ]);
      if (errors.length) {
        throw new AggregateError(errors, 'Could not restore the previous playback frame');
      }
    },
    afterCommit() {
      if (writes.length || points.length) {
        commitPoints(points);
        recheckSelection(context, layerId);
      }
    },
    dispose: () => frame.dispose(),
  };
}
