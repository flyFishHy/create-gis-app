function resultBuffers(result) {
  const buffers = new Set([result.ix.buffer, result.iy.buffer, result.pointCounts.buffer]);
  for (const column of result.metrics) {
    buffers.add(column.values.buffer);
    buffers.add(column.validCounts.buffer);
    buffers.add(column.missingCounts.buffer);
    buffers.add(column.invalidCounts.buffer);
  }
  if (result.membership) {
    buffers.add(result.membership.offsets.buffer);
    buffers.add(result.membership.indices.buffer);
  }
  return buffers;
}

function hash(buffers) {
  let result = 2166136261;
  for (const buffer of buffers) {
    const words = new Uint32Array(buffer);
    for (const word of words) result = Math.imul(result ^ word, 16777619);
  }
  return (result >>> 0).toString(16).padStart(8, '0');
}

function checkCountColumns(result, size) {
  for (const column of result.metrics) {
    let missing = 0;
    let invalid = 0;
    for (let row = 0; row < result.stats.cellCount; row++) {
      missing += column.missingCounts[row];
      invalid += column.invalidCounts[row];
      if (
        column.validCounts[row] + column.missingCounts[row] + column.invalidCounts[row] !==
        result.pointCounts[row]
      ) {
        throw new Error('Metric quality counts do not sum to pointCount');
      }
      if (!Number.isFinite(column.values[row]) && !Number.isNaN(column.values[row])) {
        throw new Error('Non-finite aggregate output');
      }
    }
    if (missing !== size / 20 || invalid !== size / 50)
      throw new Error('Unexpected fixture quality totals');
  }
}

function checkMembership(result, size) {
  const { offsets, indices } = result.membership;
  if (
    offsets.length !== result.stats.cellCount + 1 ||
    offsets.at(-1) !== size ||
    indices.length !== size
  ) {
    throw new Error('CSR size mismatch');
  }
  const seen = new Uint8Array(size);
  for (let cell = 0; cell < result.stats.cellCount; cell++) {
    let previous = -1;
    if (offsets[cell + 1] - offsets[cell] !== result.pointCounts[cell])
      throw new Error('CSR cell count mismatch');
    for (let slot = offsets[cell]; slot < offsets[cell + 1]; slot++) {
      const index = indices[slot];
      if (index >= size || seen[index] || index <= previous)
        throw new Error('Invalid CSR member order');
      seen[index] = 1;
      previous = index;
    }
  }
}

export function verifyResult(result, expected) {
  const { stats } = result;
  const { size, cellCount, membership } = expected;
  if (
    stats.inputCount !== size ||
    stats.acceptedCount !== size ||
    stats.cellCount !== cellCount ||
    stats.outsideExtentCount !== 0 ||
    stats.invalidPointCount !== 0
  ) {
    throw new Error(
      'Grid counts differ from fixture expectations ' +
        JSON.stringify({ expected: { size, cellCount }, actual: stats })
    );
  }
  let total = 0;
  for (let row = 0; row < cellCount; row++) {
    total += result.pointCounts[row];
    if (
      row &&
      (result.iy[row] < result.iy[row - 1] ||
        (result.iy[row] === result.iy[row - 1] && result.ix[row] <= result.ix[row - 1]))
    ) {
      throw new Error('Incorrect cell sort order');
    }
  }
  if (total !== size || Boolean(result.membership) !== membership)
    throw new Error('Point conservation failed');
  checkCountColumns(result, size);
  if (membership) checkMembership(result, size);

  const buffers = resultBuffers(result);
  const resultBytes = [...buffers].reduce((total, buffer) => total + buffer.byteLength, 0);
  return {
    ...stats,
    pointCountTotal: total,
    members: result.membership?.indices.length ?? 0,
    resultBytes,
    checksum: hash(buffers),
  };
}

export function summarize(samples) {
  const order = [...samples].sort((a, b) => a - b);
  return {
    min: order[0],
    median: (order[Math.floor((order.length - 1) / 2)] + order[Math.floor(order.length / 2)]) / 2,
    p95: order[Math.ceil(order.length * 0.95) - 1],
    max: order.at(-1),
  };
}
