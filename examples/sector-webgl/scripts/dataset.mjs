const longitude = 108.95;
const latitude = 34.26;
const headings = [0, 90, 180, 270, -45, 360, 137];
const frequencies = [3500, 3500, 2600, 1800, 900, 2100, 2600];
const metrics = [-95, -110, -75, null, -60, -140];

export const distributions = ['uniform', 'dense', 'duplicates', 'overlap'];

function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function* geoJson(count, distribution, seed) {
  const random = randomSource(seed);
  let x = longitude;
  let y = latitude;
  let azimuth = 0;
  const lines = [];
  yield '{"type":"FeatureCollection","features":[';
  for (let i = 0; i < count; i++) {
    if (distribution === 'overlap' || i < 5) {
      azimuth = distribution === 'overlap' ? headings[Math.floor(i / 7) % 4] : 0;
    } else if (distribution !== 'duplicates' || i % 7 === 5) {
      if (distribution === 'dense' && i % 10 < 9) {
        const district = i % 8;
        x = longitude + ((district % 4) - 1.5) * 0.025 + (random() - 0.5) * 0.017;
        y = latitude + (Math.floor(district / 4) - 0.5) * 0.04 + (random() - 0.5) * 0.02;
      } else {
        x = longitude + (random() - 0.5) * 30;
        y = latitude + (random() - 0.5) * 18;
      }
      azimuth = headings[i % headings.length];
    }
    lines.push(
      (i ? ',' : '') +
        JSON.stringify({
          type: 'Feature',
          id: i,
          geometry: {
            type: 'Point',
            coordinates: [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6],
          },
          properties: { azimuth, frequency: frequencies[i % 7], metric: metrics[i % 6] },
        })
    );
    if (lines.length === 1000) {
      yield lines.join('');
      lines.length = 0;
    }
  }
  yield lines.join('') + ']}';
}
