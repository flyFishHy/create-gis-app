/* global performance, requestAnimationFrame, setTimeout, PerformanceObserver */
export let counters;
export function measureCounters() {
  counters = Object.create(null);
  return counters;
}
export function track(key, callback) {
  if (!counters) return callback();
  const previous = counters;
  const started = performance.now();
  try {
    return callback();
  } finally {
    (previous[key] ??= []).push(performance.now() - started);
  }
}
export function stopCounters() {
  counters = undefined;
}
export const frame = () => new Promise(requestAnimationFrame);
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const longTasks = [];
const supported = PerformanceObserver.supportedEntryTypes.includes('longtask');
if (supported) {
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      longTasks.push({ start: entry.startTime, duration: entry.duration });
    }
  }).observe({ type: 'longtask', buffered: false });
}
export function longs(start, end) {
  return supported
    ? longTasks.filter((item) => item.start < end && item.start + item.duration > start)
    : null;
}
export const sum = (samples) => samples.reduce((total, value) => total + value, 0);
export function summary(samples) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    count: sorted.length,
    median: sorted.length % 2 ? sorted[middle] : (sorted[middle] + sorted[middle - 1]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted.at(-1),
  };
}
export function geojson(size) {
  return {
    type: 'FeatureCollection',
    features: Array.from({ length: size }, (_, id) => ({
      type: 'Feature',
      id,
      geometry: { type: 'Point', coordinates: [(id % 1000) / 1000, Math.floor(id / 1000) / 1000] },
      properties: {
        value: (Math.imul(id, 1664525) + 1013904223) >>> 0,
        bucket: id % 8,
      },
    })),
  };
}
