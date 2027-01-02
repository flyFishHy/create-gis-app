export const seed = 72193;
export function random() {
  let state = seed;
  return () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
}

export function points(count) {
  const draw = random();
  return Array.from({ length: count }, () => [draw() * 20 - 10, draw() * 12 - 6]);
}

export function coordinate(point, step) {
  return [point[0] + step * 0.01, point[1] + step * 0.002];
}

// Stream batches to keep server memory independent of the total number of rows.
export function* batches(discrete) {
  const locations = points(discrete ? 10000 : 1000);
  for (let id = 0; id < locations.length; id += 100) {
    const batch = [];
    for (let index = id; index < id + 100; index++) {
      for (let step = 0; step < (discrete ? 50 : 100); step++) {
        const row = { id: index, ts: 1000 * step };
        if (discrete) batch.push({ ...row, value: index + step });
        else {
          batch.push({ ...row, xy: coordinate(locations[index], step) });
          if (step % 5 === 0) batch.push({ ...row, status: step / 5 });
        }
      }
    }
    yield JSON.stringify(batch).slice(1, -1);
  }
}
