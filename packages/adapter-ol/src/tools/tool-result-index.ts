import { runCleanups } from '../lifecycle/run-cleanups.js';
import type Feature from 'ol/Feature.js';
import type GeoJSON from 'ol/format/GeoJSON.js';
import type { WritableVectorTarget } from '../layers/common/layer-binding.js';
import { olTools, type OLToolResult } from './tool-definitions.js';

export interface ToolResultEntry {
  target: WritableVectorTarget;
  feature: Feature;
  result: OLToolResult;
}

export function createToolResultIndex(
  format: GeoJSON,
  callbacks: {
    updated(entry: ToolResultEntry, previous?: ToolResultEntry): void;
    removed(entry: ToolResultEntry): void;
    changed(): void;
  }
) {
  const results = new Map<string, ToolResultEntry>();

  function remove(entry: ToolResultEntry) {
    results.delete(entry.result.id);
    callbacks.removed(entry);
  }

  function sync(target: WritableVectorTarget, projection: string) {
    const present = new Set<string>();
    for (const feature of target.source.getFeatures()) {
      const toolId = feature.get('gisToolId') as string | undefined;
      const tool = olTools.find((item) => item.id === toolId);
      const id = feature.getId();
      const geometry = feature.getGeometry();
      if (typeof id !== 'string' || !tool || !geometry || geometry.getType() !== tool.type) {
        continue;
      }
      const old = results.get(id);
      if (old && old.target.layer !== target.layer) {
        continue;
      }
      present.add(id);
      const value = feature.get('value') as OLToolResult['value'];
      const unit = feature.get('unit') as OLToolResult['unit'];
      const result: OLToolResult = {
        id,
        toolId: tool.id,
        projection,
        geometry: format.writeGeometryObject(geometry) as unknown as Record<string, unknown>,
        ...(value === undefined ? {} : { value, unit }),
      };
      const entry = { target, feature, result };
      results.set(id, entry);
      callbacks.updated(entry, old);
    }
    for (const [id, entry] of results) {
      if (entry.target.layer === target.layer && !present.has(id)) {
        remove(entry);
      }
    }
    callbacks.changed();
  }

  function release(entries: ToolResultEntry[]) {
    const errors = runCleanups(entries.map((entry) => () => remove(entry)));
    if (errors.length) {
      throw new AggregateError(errors, 'Could not release tool results.');
    }
  }
  function removeTarget(target: WritableVectorTarget): void {
    release([...results.values()].filter((entry) => entry.target === target));
    callbacks.changed();
  }

  return {
    get: (id: string) => results.get(id),
    has: (id: string) => results.has(id),
    values: () => results.values(),
    sync,
    removeTarget,
    clear: () => release([...results.values()]),
  };
}
