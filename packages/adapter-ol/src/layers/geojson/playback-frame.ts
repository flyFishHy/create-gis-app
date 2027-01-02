import type { AppContext, LayerPlaybackPort } from '@gis-kit/gis-core';
import type { CursorChange } from '@gis-kit/temporal-core';
import type Feature from 'ol/Feature.js';
import type VectorLayer from 'ol/layer/Vector.js';
import type { AttributeBinding } from './playback-binding.js';

interface Write {
  feature: Feature;
  field: string;
  before: unknown;
  after: unknown;
}

const absent = Symbol('absent property');

function prepareWrites(binding: AttributeBinding, frame: CursorChange): Write[] {
  const writes: Write[] = [];
  for (const [id, delta] of frame.changes) {
    const feature = binding.matches.get(id);
    if (!feature) {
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

function recheckSelection(context: AppContext, layerId: string) {
  const selected = context.interactions.getSelection();
  if (
    selected?.layerId === layerId &&
    (!selected.source || selected.source === 'layer') &&
    !context.layers.canSelectFeature(selected)
  ) {
    context.interactions.clearSelection();
  }
}

export function attributePlayback(
  binding: AttributeBinding,
  layer: VectorLayer,
  context: AppContext,
  layerId: string,
  invalidate: () => void
): LayerPlaybackPort {
  const redraw = () => {
    invalidate();
    layer.changed();
  };
  return {
    getExtent: () => binding.extent,
    prepareFrame(time, force) {
      const frame = binding.cursor.prepare(time, force);
      let writes: Write[];
      try {
        writes = prepareWrites(binding, frame);
      } catch (cause) {
        frame.dispose();
        throw cause;
      }
      let attempted = 0;
      return {
        apply() {
          frame.commit();
          for (const entry of writes) {
            attempted++;
            write(entry, entry.after);
          }
          if (writes.length) {
            redraw();
          }
        },
        rollback() {
          frame.rollback();
          if (attempted) {
            while (attempted) {
              const entry = writes[--attempted];
              write(entry, entry.before);
            }
            redraw();
          }
        },
        afterCommit() {
          if (writes.length) {
            recheckSelection(context, layerId);
          }
        },
        dispose: () => frame.dispose(),
      };
    },
  };
}
