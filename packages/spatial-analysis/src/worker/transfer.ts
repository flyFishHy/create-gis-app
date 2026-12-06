import { SpatialAnalysisError } from '../errors.js';
import type { GridResult, PackedXYInput } from '../types.js';

function addInputBuffer(buffers: Set<ArrayBuffer>, view: Float64Array | Uint8Array): void {
  const buffer = view.buffer;
  if (
    !(buffer instanceof ArrayBuffer) ||
    view.byteOffset !== 0 ||
    view.byteLength !== buffer.byteLength
  ) {
    throw new SpatialAnalysisError(
      'INVALID_INPUT',
      'Transfer requires a complete, ordinary ArrayBuffer view'
    );
  }
  try {
    // Both a detached buffer and a valid empty buffer report a byteLength of zero.
    if (buffer.byteLength === 0) {
      new Uint8Array(buffer, 0, 0);
    }
  } catch {
    throw new SpatialAnalysisError('INVALID_INPUT', 'Cannot transfer a detached input buffer');
  }
  buffers.add(buffer);
}

export function inputBuffers(input: PackedXYInput): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  addInputBuffer(buffers, input.x);
  addInputBuffer(buffers, input.y);
  for (const column of Object.values(input.fields)) {
    addInputBuffer(buffers, column.values);
    if (column.validity) {
      addInputBuffer(buffers, column.validity);
    }
  }
  return [...buffers];
}

export function resultBuffers(result: GridResult): ArrayBuffer[] {
  const { ix, iy, pointCounts, metrics, membership } = result;
  const buffers = new Set([ix.buffer, iy.buffer, pointCounts.buffer]);
  for (const column of metrics) {
    buffers.add(column.values.buffer);
    buffers.add(column.validCounts.buffer);
    buffers.add(column.missingCounts.buffer);
    buffers.add(column.invalidCounts.buffer);
  }
  if (membership) {
    buffers.add(membership.offsets.buffer);
    buffers.add(membership.indices.buffer);
  }
  return [...buffers].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
}
