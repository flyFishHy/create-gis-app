import { SectorWebGLLayer } from '@gis-kit/ol-extensions';
import Map from 'ol/Map.js';
import View from 'ol/View.js';
import { fromLonLat } from 'ol/proj.js';

const coordinates = [
  [107.191543, 33.173653],
  [108.939813, 34.582741],
];
const zooms = [22, 24, 26, 28];
const rotations = [0, 0.15, Math.PI / 4];

function samplePoints(clipped: boolean) {
  return [
    { x: -30, y: 100, visible: !clipped },
    { x: 30, y: 100, visible: true },
    { x: 0, y: -4, visible: false },
    { x: -3, y: 75, visible: !clipped },
    { x: 3, y: 75, visible: true },
    // Readback rounds to a physical pixel, so skip the exact clip edge.
    ...(clipped ? [] : [{ x: 0, y: 4, visible: true }]),
  ];
}

function checkFrame(
  map: Map,
  layer: SectorWebGLLayer,
  gl: WebGL2RenderingContext,
  clipped: boolean,
  id: number
): number {
  map.renderSync();
  const { canvas } = gl;
  const size = map.getSize();
  const view = map.getView();
  const center = view.getCenter();
  const resolution = view.getResolution();
  if (!size || !center || !resolution) throw new Error('Missing map view.');

  const points = samplePoints(clipped);
  const rgba = new Uint8Array(4);
  for (const { x, y, visible } of points) {
    const pixel = map.getPixelFromCoordinate([
      center[0] + x * resolution,
      center[1] + y * resolution,
    ]);
    const physicalX = Math.floor((pixel[0] * canvas.width) / size[0]);
    const physicalY = canvas.height - 1 - Math.floor((pixel[1] * canvas.height) / size[1]);
    gl.readPixels(physicalX, physicalY, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    const picked = layer.pick(map, pixel, { hitTolerance: 0, overlap: 'topmost' }).hits[0]
      ?.recordId;
    const drawn = rgba[3] > 127;
    if (drawn !== visible || picked !== (visible ? id : undefined)) {
      const context = {
        zoom: view.getZoom(),
        rotation: view.getRotation(),
        clipped,
        id,
        x,
        y,
        visible,
        drawn,
        picked,
      };
      throw new Error(`High-zoom sector mismatch: ${JSON.stringify(context)}`);
    }
  }
  if (gl.getError() !== gl.NO_ERROR) throw new Error('Could not read sector pixels.');
  return points.length;
}

export async function runSectorPrecisionCheck() {
  const layer = new SectorWebGLLayer({
    fields: { azimuth: 'azimuth', frequency: 'frequency' },
    style: { fillColor: '#ff0000', fillOpacity: 1, strokeWidth: 0 },
  });
  const centers = coordinates.map((point) => fromLonLat(point));
  const view = new View({ center: centers[0], zoom: zooms[0] });
  const map = new Map({ target: 'map', layers: [layer], view, controls: [], interactions: [] });
  try {
    await layer.setData({
      type: 'FeatureCollection',
      features: coordinates.map((point, id) => ({
        type: 'Feature',
        id,
        geometry: { type: 'Point', coordinates: point },
        properties: { azimuth: 0, frequency: 3500 },
      })),
    });
    if (layer.getDataStats()?.chunks !== 1)
      throw new Error('Expected both sectors in one wide chunk.');
    map.renderSync();
    const canvas = map.getViewport()?.querySelector<HTMLCanvasElement>('.ol-sector-webgl');
    const gl = canvas?.getContext('webgl2');
    if (!gl) throw new Error('Missing WebGL frame.');
    const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = rendererInfo ? gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL) : null;

    let checks = 0;
    for (const zoom of zooms) {
      view.setZoom(zoom);
      const padding = 100 * view.getResolution()!;
      for (const rotation of rotations) {
        view.setRotation(rotation);
        for (const [id, center] of centers.entries()) {
          const [x, y] = center;
          view.setCenter(center);
          layer.setExtent(undefined);
          checks += checkFrame(map, layer, gl, false, id);
          layer.setExtent([x, y - padding, x + 2 * padding, y + 2 * padding]);
          checks += checkFrame(map, layer, gl, true, id);
        }
      }
    }
    return { checks, zooms, rotations, dpr: window.devicePixelRatio, renderer };
  } finally {
    map.removeLayer(layer);
    layer.dispose();
    map.dispose();
  }
}
