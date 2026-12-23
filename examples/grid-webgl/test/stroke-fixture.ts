import { affineInverse } from '../../../packages/ol-extensions/dist/grid/grid-frame.js';
import { aggregateGrid } from '@gis-kit/spatial-analysis';
import type { GridBounds } from '@gis-kit/spatial-analysis';
import type { GridFrame } from '../../../packages/ol-extensions/dist/grid/grid-frame.js';
import type { GridRenderer } from '../../../packages/ol-extensions/dist/grid/grid-renderer.js';
export type Point = readonly [number, number];
type Frame = (rotation: number, ratio: number, clip?: GridBounds) => GridFrame;
export type Inputs = { renderer: GridRenderer; gl: WebGL2RenderingContext; frame: Frame };
const crs = 'EPSG:3857';

export function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

export function fixture(points: readonly (readonly [number, number, number?])[]) {
  return aggregateGrid(
    {
      kind: 'xy',
      crs,
      points: points.map(([xx, yy, rule]) => ({
        x: 10 * xx + 5,
        y: 10 * yy + 5,
        properties: { rule },
      })),
    },
    { grid: { crs, cellSize: 10 }, metrics: [{ id: 'rule', field: 'rule', operation: 'avg' }] }
  );
}

export function readFrame(gl: WebGL2RenderingContext) {
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const data = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return { width, height, data };
}

export function strokes(width: number, opacity: number) {
  return { strokeWidth: width, fillOpacity: 0, strokeColor: '#fff', strokeOpacity: opacity };
}

export function makeFrame(rotation: number, ratio: number, clip?: GridBounds): GridFrame {
  const cos = Math.cos(rotation) * 4,
    sin = Math.sin(rotation) * 4;
  const linear = [cos, sin, sin, -cos] as const;
  const inverse = affineInverse(linear);
  assert(inverse, 'Frame is singular');
  return {
    mapId: 'fixture',
    center: [0, 0],
    size: [160, 160],
    pixelRatio: ratio,
    rotation,
    resolution: 0.25,
    opacity: 1,
    linear,
    inverse,
    anchorPixel: [80, 80],
    cssUnits: [4, 4],
    extent: [-60, -60, 60, 60],
    clip,
  };
}
