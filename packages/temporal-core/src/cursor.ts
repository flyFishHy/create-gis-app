import { evaluate, samplingRules, type Reading, type Track, type Value } from './sample.js';
import { parseTime } from './time.js';
import type {
  CompiledSeries,
  CursorChange,
  EntityId,
  SamplingOptions,
  Scalar,
  SeriesCursor,
  XY,
} from './types.js';

interface Slot {
  readonly id: EntityId;
  readonly track: Track;
  reading: Reading;
}

interface Update {
  readonly index: number;
  readonly slot: Slot;
  readonly previous: Reading;
  readonly candidate: Reading;
}

interface Delta {
  position?: XY | null;
  attributes: Map<string, Scalar | undefined>;
}

const initial: Reading = { left: -1, value: undefined, next: -Infinity };

function same(first: Value | undefined, second: Value | undefined): boolean {
  if (first === second) {
    return true;
  }
  return (
    !!first &&
    !!second &&
    typeof first === 'object' &&
    typeof second === 'object' &&
    first[0] === second[0] &&
    first[1] === second[1]
  );
}

function record(changes: Map<EntityId, Delta>, slot: Slot, value: Value | undefined) {
  const { id, track } = slot;
  const delta: Delta = changes.get(id) ?? { attributes: new Map<string, Scalar | undefined>() };
  if (track.field === undefined) {
    delta.position = value as XY | null | undefined;
  } else {
    delta.attributes.set(track.field, value as Scalar | undefined);
  }
  changes.set(id, delta);
}

// The minimum next-change time is at the root. A discrete frame with no due
// channel stops at that one comparison, without allocating a copy of the heap.
function siftDown(heap: Slot[], index: number): void {
  const slot = heap[index];
  let parent = index;
  while (2 * parent + 1 < heap.length) {
    let child = 2 * parent + 1;
    if (child + 1 < heap.length && heap[child + 1].reading.next < heap[child].reading.next) {
      child++;
    }
    if (slot.reading.next <= heap[child].reading.next) {
      break;
    }
    heap[parent] = heap[child];
    parent = child;
  }
  heap[parent] = slot;
}

function stage(heap: Slot[], time: number | null, all: boolean) {
  const updates: Update[] = [];
  const changes = new Map<EntityId, Delta>();
  function visit(index: number) {
    const slot = heap[index];
    if (!slot || (!all && time !== null && slot.reading.next > time)) {
      return;
    }
    const previous = slot.reading;
    const candidate = time === null ? initial : evaluate(slot.track, time, previous.left);
    if (!same(previous.value, candidate.value)) {
      record(changes, slot, candidate.value);
    }
    updates.push({ slot, index, previous, candidate });
    visit(2 * index + 1);
    visit(2 * index + 2);
  }
  visit(0);
  return { updates, changes };
}

export function createCursor(
  compiled: CompiledSeries,
  options: SamplingOptions = {}
): SeriesCursor {
  const tracks = samplingRules(options);
  const heap: Slot[] = [];
  for (const [id, entity] of compiled.entities) {
    for (const track of tracks(entity)) {
      heap.push({ id, track, reading: initial });
    }
  }
  let current: number | null = null;
  let revision = 0;
  return {
    prepare(time, force = false): CursorChange {
      if (time !== null) {
        parseTime(time);
      }
      const before = current;
      const version = revision;
      const all = force || before === null || time === null || time < before;
      const { updates, changes } = stage(heap, time, all);
      let committed = false;
      let closed = false;
      return {
        changes,
        commit() {
          if (closed || committed || revision !== version) {
            throw new Error('Stale cursor change.');
          }
          // Visit children before parents. Sifting within one subtree cannot
          // invalidate the saved indices of the remaining parents or siblings.
          for (let index = updates.length - 1; index >= 0; index--) {
            const update = updates[index];
            update.slot.reading = update.candidate;
            siftDown(heap, update.index);
          }
          current = time;
          revision++;
          committed = true;
        },
        rollback() {
          if (closed || !committed) {
            return;
          }
          if (revision !== version + 1) {
            throw new Error('Cannot roll back a superseded cursor change.');
          }
          for (const update of updates) {
            update.slot.reading = update.previous;
          }
          // Only failure recovery needs a full heap rebuild.
          for (let index = Math.floor(heap.length / 2) - 1; index >= 0; index--) {
            siftDown(heap, index);
          }
          current = before;
          revision++;
          closed = true;
        },
        dispose() {
          closed = true;
          updates.length = 0;
        },
      };
    },
  };
}
