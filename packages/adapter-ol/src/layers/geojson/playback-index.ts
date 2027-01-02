import type {
  DataSet,
  JsonValue,
  LayerTimeAxis,
  PreparedDataChange,
  ResourceScope,
  Unsubscribe,
} from '@gis-kit/gis-core';
import type { CompiledSeries } from '@gis-kit/temporal-core';
import { runCleanups } from '../../lifecycle/run-cleanups.js';

interface Consumer {
  compile(input: JsonValue): CompiledSeries;
  prepare(series: CompiledSeries): PreparedDataChange;
}

interface Entry {
  series: CompiledSeries;
  consumers: Set<Consumer>;
}

interface IndexOwner {
  entries: Map<string, Entry>;
  stop: Unsubscribe;
}

// The DataSet instance identifies the application and source. Each successful
// update replaces the entire generation, even if the array identity is unchanged.
const owners = new WeakMap<DataSet<JsonValue>, IndexOwner>();

export function indexKey(axis: LayerTimeAxis, mercator: boolean) {
  const { joinField, position } = axis;
  return JSON.stringify([
    typeof joinField === 'string' ? joinField : joinField.recordField,
    axis.timeField,
    axis.timeFormat ?? 'epoch-ms',
    typeof position === 'object' ? [position.x, position.y] : position,
    axis.positionProjection ?? 'EPSG:4326',
    !!position && mercator,
    axis.fields,
    axis.linearFields ?? [],
  ]);
}

function finish(changes: PreparedDataChange[], step: 'dispose' | 'rollback' | 'afterCommit') {
  const ordered = step === 'afterCommit' ? changes : [...changes].reverse();
  const errors = runCleanups(ordered.map((change) => () => change[step]?.()));
  if (errors.length) {
    throw new AggregateError(errors, 'Playback data change failed during ' + step);
  }
}

function prepareUpdate(entries: Map<string, Entry>, input: JsonValue): PreparedDataChange {
  const staged = new Map<Entry, CompiledSeries>();
  const changes: PreparedDataChange[] = [];
  try {
    for (const entry of entries.values()) {
      for (const consumer of entry.consumers) {
        const series = staged.get(entry) ?? consumer.compile(input);
        staged.set(entry, series);
        changes.push(consumer.prepare(series));
      }
    }
  } catch (cause) {
    try {
      finish(changes, 'dispose');
    } catch (cleanup) {
      throw new AggregateError([cause, cleanup], 'Failed to release staged playback layers', {
        cause,
      });
    }
    throw cause;
  }
  const attempted: PreparedDataChange[] = [];
  return {
    apply() {
      for (const change of changes) {
        attempted.push(change);
        change.apply();
      }
    },
    rollback: () => finish(attempted, 'rollback'),
    afterCommit() {
      for (const [entry, series] of staged) {
        entry.series = series;
      }
      finish(changes, 'afterCommit');
    },
    dispose: () => finish(changes, 'dispose'),
  };
}

export function connectIndex(
  rows: DataSet<JsonValue>,
  key: string,
  consumer: Consumer,
  resources: ResourceScope
) {
  let owner = owners.get(rows);
  const existing = owner?.entries.get(key);
  const entry = existing ?? {
    series: consumer.compile(rows.data!),
    consumers: new Set<Consumer>(),
  };
  if (!owner) {
    const entries = new Map<string, Entry>();
    const stop = rows.registerUpdateParticipant!((data) => prepareUpdate(entries, data));
    owner = { entries, stop };
    owners.set(rows, owner);
  }
  owner.entries.set(key, entry);
  entry.consumers.add(consumer);
  resources.add(() => {
    entry.consumers.delete(consumer);
    if (!entry.consumers.size) {
      owner.entries.delete(key);
    }
    if (!owner.entries.size) {
      owners.delete(rows);
      owner.stop();
    }
  });
  return entry.series;
}
