import { log } from 'node:console';
import { readFile, writeFile } from 'node:fs/promises';
import { URL } from 'node:url';

const origin = [-105.006475, 39.728263];
const metersPerDegree = [111_320 * Math.cos((origin[1] * Math.PI) / 180), 111_132];
const seed = 20261211;
const routes = [
  {
    id: 'E01',
    road: 'arterial',
    path: [
      [-400, 30],
      [170, 30],
      [1120, 105],
      [2900, 105],
    ],
  },
  {
    id: 'E02',
    road: 'arterial',
    path: [
      [-320, 640],
      [740, 640],
      [1920, 710],
      [2900, 710],
    ],
  },
  {
    id: 'E03',
    road: 'arterial',
    path: [
      [-230, 1290],
      [600, 1290],
      [1760, 1220],
      [2780, 1440],
    ],
  },
  {
    id: 'E04',
    road: 'collector',
    path: [
      [-280, 2030],
      [670, 1980],
      [1870, 1980],
      [2780, 2190],
    ],
  },
  {
    id: 'N01',
    road: 'arterial',
    path: [
      [300, -400],
      [300, 520],
      [260, 1450],
      [260, 2130],
    ],
  },
  {
    id: 'N02',
    road: 'arterial',
    path: [
      [910, -320],
      [910, 870],
      [960, 1580],
      [960, 2300],
    ],
  },
  {
    id: 'N03',
    road: 'collector',
    path: [
      [1830, -400],
      [1830, 910],
      [1770, 1690],
      [1770, 2310],
    ],
  },
  {
    id: 'N04',
    road: 'collector',
    path: [
      [2630, -170],
      [2490, 720],
      [2580, 1410],
      [2680, 2130],
    ],
  },
  {
    id: 'P01',
    road: 'parkway',
    path: [
      [-380, 580],
      [20, 410],
      [560, 370],
      [1220, 570],
      [1720, 930],
      [2160, 1300],
      [2790, 1710],
    ],
  },
  {
    id: 'P02',
    road: 'parkway',
    path: [
      [360, 2150],
      [650, 1790],
      [1240, 1570],
      [1930, 1530],
      [2640, 1760],
    ],
  },
  {
    id: 'L01',
    road: 'local',
    path: [
      [300, 780],
      [650, 780],
      [650, 1110],
      [830, 1110],
      [830, 1310],
      [1010, 1310],
    ],
  },
  {
    id: 'L02',
    road: 'local',
    path: [
      [1370, 105],
      [1370, 415],
      [1580, 415],
      [1580, 790],
      [2050, 790],
    ],
  },
];

function randomSource() {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, decimals = 1) {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

function localPoint(coordinates) {
  return coordinates.map((value, axis) => (value - origin[axis]) * metersPerDegree[axis]);
}

function toCoordinates(point) {
  return point.map((value, axis) => round(origin[axis] + value / metersPerDegree[axis], 6));
}

async function loadSites() {
  const fixture = new URL('../public/data/cells.geojson', import.meta.url);
  const { features } = JSON.parse(await readFile(fixture, 'utf8'));
  const unique = new Map();
  for (const { geometry, properties } of features) {
    unique.set(properties.siteId, localPoint(geometry.coordinates));
  }
  return [...unique].map(([id, point]) => ({ id, point }));
}

function nearestSite([xx, yy], sites) {
  let nearest;
  let square = Infinity;
  for (const site of sites) {
    const distance = (site.point[0] - xx) ** 2 + (site.point[1] - yy) ** 2;
    if (distance < square) {
      square = distance;
      nearest = site;
    }
  }
  return { id: nearest.id, distance: Math.sqrt(square) };
}

function drivePoints(route, trip, random) {
  const path = trip.reversed ? [...route.path].reverse() : route.path;
  const points = [];
  let carry = random() * 15;
  for (let index = 1; index < path.length; index++) {
    const [xx, yy] = path[index - 1];
    const [dx, dy] = [path[index][0] - xx, path[index][1] - yy];
    const length = Math.hypot(dx, dy);
    while (carry < length) {
      const lateral = 3 + (random() - 0.5) * 5;
      points.push([
        xx + (dx * carry - dy * lateral) / length,
        yy + (dy * carry + dx * lateral) / length,
      ]);
      carry += 11 + trip.speed * (0.6 + random() * 0.7);
    }
    carry -= length;
  }
  return points;
}

function signalReading([xx, yy], distance, trip, random) {
  const urbanDistance = ((xx - 1430) / 530) ** 2 + ((yy - 630) / 390) ** 2;
  const urbanShadow = 10 * Math.exp(-urbanDistance);
  const shadow = urbanShadow + 2.6 * (1 + Math.sin(xx / 147 + yy / 220));
  const noise = (random() + random() - 1) * 8;
  const rsrp = clamp(-73 - 29 * Math.log10(1 + distance / 42) - shadow + noise, -125, -63);
  const load = trip.peak ? 0.74 : 0.37;
  const sinr = clamp(19 + (rsrp + 82) * 0.55 - load * 8 + (random() - 0.5) * 7, -9, 31);
  const loss = rsrp < -108 ? 0.46 : 0.075;
  const rate = 60 * Math.log2(1 + 10 ** (sinr / 10)) * (1 - load) * (0.65 + random() * 0.5);
  return {
    rsrpDbm: round(rsrp),
    sinrDb: round(sinr),
    downlinkMbps: random() < loss ? null : round(rate),
  };
}

function sampleFeatures(sites) {
  const random = randomSource();
  const features = [];
  const trips = routes.flatMap((route) =>
    Array.from({ length: route.road === 'arterial' ? 4 : 2 }, (_, index) => ({
      route,
      number: index + 1,
      reversed: index % 2 === 1,
      peak: index < 2,
      speed: route.road === 'local' ? 4 : 8,
    }))
  );
  for (const [index, trip] of trips.entries()) {
    const start = Date.UTC(2026, 10, 18, trip.peak ? 15 : 20, index);
    const { route } = trip;
    const tripId = route.id + '-' + trip.number;
    drivePoints(route, trip, random).forEach((point, row) => {
      const site = nearestSite(point, sites);
      features.push({
        type: 'Feature',
        id: tripId + '-' + (row + 1),
        geometry: { type: 'Point', coordinates: toCoordinates(point) },
        properties: {
          routeId: route.id,
          tripId,
          roadClass: route.road,
          measuredAt: new Date(start + row * 1800).toISOString(),
          siteId: site.id,
          ...signalReading(point, site.distance, trip, random),
        },
      });
    });
  }
  return features;
}

const features = sampleFeatures(await loadSites());
const fixture =
  '{"type":"FeatureCollection","features":[\n' +
  features.map((feature) => JSON.stringify(feature)).join(',\n') +
  '\n]}\n';
await writeFile(new URL('../public/data/denver-drive-test.geojson', import.meta.url), fixture);
log('Generated ' + features.length + ' Denver drive-test samples (seed ' + seed + ').');
