import Layer from 'ol/layer/Layer.js';
import type { FrameState } from 'ol/Map.js';
import type { SectorChunk } from '../../../../packages/ol-extensions/src/sector/data/snapshot.js';
import { sectorGeometryStride } from '../../../../packages/ol-extensions/src/sector/geometry.js';

export function canvasReference(chunks: readonly SectorChunk[]) {
  const canvas = document.createElement('canvas');
  canvas.className = 'ol-layer';
  canvas.style.position = 'absolute';
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is unavailable.');
  const palette = new Map<number, string>();
  let paths = 0;

  const render = (frame: FrameState) => {
    const [width, height] = frame.size;
    const { pixelRatio, extent } = frame;
    const resolution = frame.viewState.resolution;
    const pixelWidth = Math.round(width * pixelRatio);
    const pixelHeight = Math.round(height * pixelRatio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    if (!extent) return canvas;
    const pad = 2.5 * resolution;
    const [a, b, c, d, e, f] = frame.coordinateToPixelTransform;
    let previousColor = -1;
    for (const {
      extent: bounds,
      origin: [x0, y0],
      geometry,
      colors,
    } of chunks) {
      if (
        bounds[0] > extent[2] + pad ||
        bounds[2] < extent[0] - pad ||
        bounds[1] > extent[3] + pad ||
        bounds[3] < extent[1] - pad
      )
        continue;
      const ox = a * x0 + c * y0 + e;
      const oy = b * x0 + d * y0 + f;
      for (let i = 0, j = 0; i < geometry.length; i += sectorGeometryStride, j += 4) {
        const localX = geometry[i] + geometry[i + 6];
        const localY = geometry[i + 1] + geometry[i + 7];
        const x = ox + a * localX + c * localY;
        const y = oy + b * localX + d * localY;
        const sine = geometry[i + 3];
        const cosine = geometry[i + 4];
        const radius = (geometry[i + 2] * Math.hypot(sine, cosine)) / resolution;
        if (
          x + radius + 2.5 < 0 ||
          x - radius - 2.5 > width ||
          y + radius + 2.5 < 0 ||
          y - radius - 2.5 > height
        )
          continue;
        const heading = Math.atan2(b * sine + d * cosine, a * sine + c * cosine);
        const half = geometry[i + 5];
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.arc(x, y, radius, heading - half, heading + half);
        ctx.closePath();
        const color = (colors[j] << 16) | (colors[j + 1] << 8) | colors[j + 2];
        if (color !== previousColor) {
          let css = palette.get(color);
          if (!css) {
            css = `rgb(${colors[j]} ${colors[j + 1]} ${colors[j + 2]})`;
            palette.set(color, css);
          }
          ctx.fillStyle = css;
          previousColor = color;
        }
        ctx.globalAlpha = (0.8 * colors[j + 3]) / 255;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.stroke();
        paths++;
      }
    }
    return canvas;
  };
  return {
    layer: new Layer({ render }),
    takePaths() {
      const result = paths;
      paths = 0;
      return result;
    },
    dispose() {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
