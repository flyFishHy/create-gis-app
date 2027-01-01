import { highlightPaint } from '../highlight-style.js';
import type { FrameState } from 'ol/Map.js';
import { readSectorFrame } from './ol-frame.js';
import { createBatch, stageBatch } from './batch.js';
import type { ColorUpload, SectorBatch } from './batch.js';
import {
  emptySectorExtent,
  intersectsViewport,
  sectorGeometryStride,
  writeSectorExtent,
} from './geometry.js';
import type { SectorExtent } from './geometry.js';
import { locateSector } from './picking.js';
import type { DrawnFrame } from './picking.js';
import type { SectorChunk, SectorPaint, SectorSnapshot } from './data/snapshot.js';

interface SectorHighlight {
  origin: SectorChunk['origin'];
  extent: SectorExtent;
  geometry: Float32Array;
  instanceId: number;
}

export function highlightForRecord(
  snapshot: SectorSnapshot,
  row: number
): SectorHighlight | undefined {
  if (row < 0) return;
  const instanceId = snapshot.recordInstances[row];
  if (instanceId < 0) return;
  const { chunk, localIndex } = locateSector(snapshot, instanceId);
  const extent = emptySectorExtent();
  const offset = localIndex * sectorGeometryStride;
  writeSectorExtent(extent, chunk.origin, chunk.geometry, offset);
  return {
    origin: chunk.origin,
    extent,
    geometry: chunk.geometry.subarray(offset, offset + sectorGeometryStride),
    instanceId,
  };
}

export class SectorRenderer {
  highlightPaint = highlightPaint('sector');
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private chunks: readonly SectorChunk[];
  private paint: SectorPaint;
  private batch: SectorBatch | undefined;
  private drawnFrame: DrawnFrame | undefined;
  private highlight: SectorHighlight | undefined;
  private disposed = false;
  onRestored: (() => void) | undefined;
  onLost: (() => void) | undefined;
  onError: ((error: unknown) => void) | undefined;

  constructor(chunks: readonly SectorChunk[], paint: SectorPaint) {
    this.chunks = chunks;
    this.paint = paint;
    if (!Number.isFinite(Math.fround(paint.width)) || paint.width < 0) {
      throw new RangeError('Sector strokeWidth must be finite and non-negative.');
    }
    if (paint.color.some((channel) => !(channel >= 0 && channel <= 1))) {
      throw new RangeError('Sector strokeColor channels must be in [0, 1].');
    }

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ol-layer ol-sector-webgl';
    Object.assign(this.canvas.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      pointerEvents: 'none',
    });
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('SectorWebGLLayer requires WebGL2.');
    this.gl = gl;
    if (chunks.length) this.batch = createBatch(gl, chunks);
    this.canvas.addEventListener('webglcontextlost', this.contextLost);
    this.canvas.addEventListener('webglcontextrestored', this.contextRestored);
  }

  async stageGeometry(
    chunks: readonly SectorChunk[],
    signal: AbortSignal
  ): Promise<SectorBatch | undefined> {
    this.ensureContext();
    return chunks.length ? stageBatch(this.gl, chunks, signal) : undefined;
  }

  async stageColors(
    colors: readonly Uint8Array[],
    signal: AbortSignal
  ): Promise<ColorUpload | undefined> {
    this.ensureContext();
    if (colors.length && !this.batch) throw new Error('Sector color buffers are unavailable.');
    return this.batch?.stageColors(colors, signal);
  }

  private ensureContext(): void {
    if (this.disposed || this.gl.isContextLost())
      throw new Error('Sector WebGL context is unavailable.');
  }

  replace(
    chunks: readonly SectorChunk[],
    next: SectorBatch | undefined,
    highlight: SectorHighlight | undefined
  ): void {
    this.ensureContext();
    if (highlight) next?.uploadHighlight(highlight.geometry);
    if (this.gl.getError() !== this.gl.NO_ERROR)
      throw new Error('Could not activate sector geometry.');
    const previous = this.batch;
    this.chunks = chunks;
    this.batch = next;
    this.highlight = highlight;
    this.clearDrawnFrame();
    this.gl.useProgram(null);
    previous?.dispose();
  }

  replaceColors(chunks: readonly SectorChunk[], upload: ColorUpload | undefined): void {
    this.ensureContext();
    upload?.apply();
    this.chunks = chunks;
    this.clearDrawnFrame();
  }

  setPaint(paint: SectorPaint): void {
    this.paint = paint;
    this.clearDrawnFrame();
  }

  setHighlight(highlight: SectorHighlight | undefined): void {
    if (highlight && highlight.instanceId !== this.highlight?.instanceId) {
      this.batch?.uploadHighlight(highlight.geometry);
    }
    this.highlight = highlight;
  }

  clearDrawnFrame(): void {
    this.drawnFrame = undefined;
  }

  getDrawnFrame(): DrawnFrame | undefined {
    return this.gl.isContextLost() ? undefined : this.drawnFrame;
  }

  getPickStrokeWidth(): number {
    return this.paint.color[3] > 0 ? this.paint.width : 0;
  }

  render(frame: FrameState): HTMLCanvasElement {
    const { gl, canvas } = this;
    this.clearDrawnFrame();
    if (this.disposed || gl.isContextLost()) return canvas;
    if (frame.viewState.projection.getCode() !== 'EPSG:3857') {
      throw new Error('SectorWebGLLayer requires an EPSG:3857 view.');
    }

    const view = readSectorFrame(frame);
    const { width, height, pixelRatio } = view;
    const physicalWidth = Math.round(width * pixelRatio);
    const physicalHeight = Math.round(height * pixelRatio);
    if (canvas.width !== physicalWidth) canvas.width = physicalWidth;
    if (canvas.height !== physicalHeight) canvas.height = physicalHeight;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.style.opacity = String(view.opacity);
    gl.viewport(0, 0, physicalWidth, physicalHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const batch = this.batch;
    if (
      !batch ||
      !physicalWidth ||
      !physicalHeight ||
      !view.opacity ||
      view.emptyClip ||
      !view.extent
    ) {
      return canvas;
    }

    const { uniforms } = batch;
    gl.useProgram(batch.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix2fv(uniforms.worldToPixel, false, view.linear);
    gl.uniform2f(uniforms.viewport, width, height);
    gl.uniform1f(uniforms.resolution, view.resolution);
    gl.uniform1f(uniforms.fillOpacity, this.paint.fillOpacity);
    gl.uniform1f(uniforms.strokeWidth, this.paint.width);
    gl.uniform4fv(uniforms.strokeColor, this.paint.color);
    gl.uniform1i(uniforms.hasClip, view.clip ? 1 : 0);
    const {
      linear: [a, b, c, d],
      clip,
    } = view;
    const [centerX, centerY] = frame.viewState.center;
    const draw = ([x, y]: SectorChunk['origin'], vao: WebGLVertexArrayObject, count: number) => {
      // Subtract a camera-relative anchor before adding the low part of the center in the shader.
      const localViewX = centerX - x;
      const localViewY = centerY - y;
      const anchorX = Math.fround(localViewX);
      const anchorY = Math.fround(localViewY);
      const dx = anchorX - localViewX;
      const dy = anchorY - localViewY;
      gl.uniform4f(
        uniforms.anchor,
        anchorX,
        anchorY,
        width / 2 + a * dx + c * dy,
        height / 2 + b * dx + d * dy
      );
      if (clip)
        gl.uniform4f(
          uniforms.clip,
          clip[0] - centerX - dx,
          clip[1] - centerY - dy,
          clip[2] - centerX - dx,
          clip[3] - centerY - dy
        );
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    };
    const visibleChunks = new Uint8Array(batch.chunks.length);
    const padding = (this.paint.width / 2 + 2) * view.resolution;
    for (let i = 0; i < batch.chunks.length; i++) {
      const { origin, extent, vao, count } = batch.chunks[i];
      if (!intersectsViewport(extent, view.extent, padding)) continue;
      if (clip && !intersectsViewport(extent, clip, padding)) continue;
      draw(origin, vao, count);
      visibleChunks[i] = 1;
    }
    const highlight = this.highlight;
    const { width: highlightStrokeWidth, color } = this.highlightPaint;
    const highlightPadding = (highlightStrokeWidth / 2 + 2) * view.resolution;
    if (
      highlight &&
      intersectsViewport(highlight.extent, view.extent, highlightPadding) &&
      (!clip || intersectsViewport(highlight.extent, clip, highlightPadding))
    ) {
      gl.uniform1f(uniforms.strokeWidth, highlightStrokeWidth);
      gl.uniform4f(uniforms.strokeColor, ...color);
      gl.vertexAttrib4f(5, 0, 0, 0, 0);
      draw(highlight.origin, batch.highlightVao, 1);
    }
    this.drawnFrame = { view, visibleChunks };
    return canvas;
  }

  private readonly contextLost = (event: Event) => {
    event.preventDefault();
    this.batch = undefined;
    this.clearDrawnFrame();
    this.onLost?.();
  };

  private readonly contextRestored = () => {
    try {
      if (this.chunks.length) this.batch = createBatch(this.gl, this.chunks);
      if (this.highlight) this.batch?.uploadHighlight(this.highlight.geometry);
      if (this.gl.getError() !== this.gl.NO_ERROR)
        throw new Error('Could not restore sector resources.');
      this.onRestored?.();
    } catch (error) {
      this.batch?.dispose();
      this.batch = undefined;
      this.onError?.(error);
    }
  };

  dispose(): void {
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.contextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.contextRestored);
    if (this.batch) {
      this.gl.useProgram(null);
      this.batch.dispose();
    }
    this.batch = undefined;
    this.highlight = undefined;
    this.clearDrawnFrame();
    this.chunks = [];
    this.onRestored = undefined;
    this.onLost = undefined;
    this.onError = undefined;
  }
}
