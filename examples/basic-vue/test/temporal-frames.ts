// Design §2.1. The last seek must undo every override from the end of playback.
export const frames = [
  // ms, rsrp, fill, car longitude, speed, status, trace longitude
  [0, -85, '#198754', 108.94, 10, 'moving', null],
  [2000, -85, '#198754', 108.944, 14, 'moving', 108.94],
  [4000, -102, '#D64545', 108.948, 18, 'slow', 108.946666667],
  [5000, -102, '#D64545', 108.95, 20, 'moving', 108.95],
  [8000, null, '#94A3B8', 108.956, 26, 'moving', 108.96],
  [10000, null, '#94A3B8', 108.96, 30, 'arrived', 108.96],
  [0, -85, '#198754', 108.94, 10, 'moving', null],
] as const;
