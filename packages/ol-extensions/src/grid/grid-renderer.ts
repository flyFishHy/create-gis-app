import { highlightPaint } from '../highlight-style.js';
import type { GridBounds } from '@gis-kit/spatial-analysis';
import { checkedUpload, createBatch, releaseBatches } from './grid-buffers.js';
import type { GridBatch } from './grid-buffers.js';
import { expandBounds, gridStroke, intersectsWorld } from './grid-frame.js';
import type { GridFrame } from './grid-frame.js';
import { bindGridFrame, bindGridStyle, createGridProgram } from './grid-program.js';
import type { GridProgram } from './grid-program.js';
import type { NormalGridStyle } from './grid-style.js';
import { GEOMETRY_STRIDE, packGridBounds } from './layout.js';
import type { GridChunk, GridLayout } from './layout.js';
import { PALETTE_STRIDE } from './palette.js';
import { gridTimeSlice } from './time-slice.js';
import { GridRenderError } from './types.js';

interface Resources {
  readonly shader: GridProgram;
  readonly quad: WebGLBuffer;
}

export interface GridStage {
  readonly layout: GridLayout;
  readonly batches: GridBatch[];
  readonly generation: number;
  readonly sharedGeometry: boolean;
  released: boolean;
}

type Notify = (event: 'lost' | 'restored' | 'error', error?: unknown) => void;

function makeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' });
  canvas.className = 'ol-layer';
  return canvas;
}

function makeResources(gl: WebGL2RenderingContext): Resources {
  const shader = createGridProgram(gl);
  try {
    const quad = checkedUpload(gl, Float32Array.of(0, 0, 1, 0, 0, 1, 1, 1));
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    return { shader, quad };
  } catch (error) {
    gl.deleteProgram(shader.program);
    throw error;
  }
}

function makeBatch(
  gl: WebGL2RenderingContext,
  quad: WebGLBuffer,
  stage: {
    readonly layout: GridLayout;
    readonly palette: ArrayBuffer;
    readonly reused?: GridBatch;
  },
  chunk: GridChunk
): GridBatch {
  const { first, count } = chunk;
  const offset = (first * GEOMETRY_STRIDE) / 4;
  return createBatch(gl, quad, {
    chunk,
    geometry:
      stage.reused?.geometry ??
      stage.layout.geometry.subarray(offset, offset + (count * GEOMETRY_STRIDE) / 4),
    palette: new Uint8Array(stage.palette, first * PALETTE_STRIDE, count * PALETTE_STRIDE),
  });
}

function visibleChunk(chunk: GridChunk, frame: GridFrame, radius = 0): boolean {
  const bounds = expandBounds(chunk.bounds, frame.cssUnits, radius);
  return (
    intersectsWorld(bounds, frame.extent) && (!frame.clip || intersectsWorld(bounds, frame.clip))
  );
}

export class GridRenderer {
  highlightPaint = highlightPaint('grid');
  readonly canvas = makeCanvas();
  readonly #gl: WebGL2RenderingContext;
  #resources?: Resources;
  #active?: GridStage;
  #highlight?: GridBatch;
  #generation = 0;
  #disposed = false;
  #invalidSize = false;
  highlighted = false;

  constructor(readonly notify: Notify) {
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
    });
    if (!gl) {
      throw new GridRenderError('GRID_WEBGL', 'Grid rendering requires WebGL2');
    }
    this.#gl = gl;
    this.#resources = makeResources(gl);
    this.canvas.addEventListener('webglcontextlost', this.#lose);
    this.canvas.addEventListener('webglcontextrestored', this.#restore);
  }

  get ready(): boolean {
    return !this.#disposed && this.#resources !== undefined && !this.#gl.isContextLost();
  }

  #lose = (event: Event): void => {
    event.preventDefault();
    this.#generation++;
    this.#resources = undefined;
    this.#active = undefined;
    this.#highlight = undefined;
    this.notify('lost');
  };

  #restore = (): void => {
    if (this.#disposed) {
      return;
    }
    try {
      this.#resources = makeResources(this.#gl);
      this.notify('restored');
    } catch (error) {
      this.notify('error', error);
    }
  };

  #assertAvailable(generation: number, signal?: AbortSignal): Resources {
    signal?.throwIfAborted();
    if (this.#disposed) {
      throw new GridRenderError('GRID_DISPOSED', 'Grid renderer has been disposed');
    }
    if (generation !== this.#generation || !this.#resources || this.#gl.isContextLost()) {
      throw new GridRenderError('GRID_CONTEXT_LOST', 'Grid WebGL context is not available');
    }
    return this.#resources;
  }

  async stage(layout: GridLayout, palette: ArrayBuffer, signal?: AbortSignal): Promise<GridStage> {
    const generation = this.#generation;
    this.#assertAvailable(generation, signal);
    const previous = this.#active;
    const sharedGeometry = previous?.layout === layout;
    const next: GridStage = { layout, batches: [], generation, sharedGeometry, released: false };
    try {
      const slice = gridTimeSlice(signal);
      for (const [index, chunk] of layout.chunks.entries()) {
        const pause = slice.pause(index * 512);
        if (pause) {
          await pause;
        }
        const { quad } = this.#assertAvailable(generation, signal);
        const reused = sharedGeometry ? previous.batches[index] : undefined;
        next.batches.push(makeBatch(this.#gl, quad, { layout, palette, reused }, chunk));
      }
      return next;
    } catch (error) {
      this.release(next);
      throw error;
    }
  }

  commit(stage: GridStage): void {
    this.#assertAvailable(stage.generation);
    if (stage.released) {
      throw new GridRenderError('GRID_WEBGL', 'Grid stage has already been released');
    }
    const previous = this.#active;
    this.#active = stage;
    if (previous) {
      previous.released = true;
      releaseBatches(this.#gl, previous.batches, !stage.sharedGeometry);
    }
  }

  release(stage: GridStage): void {
    if (stage.released || this.#active === stage) {
      return;
    }
    stage.released = true;
    if (stage.generation === this.#generation && !this.#gl.isContextLost()) {
      releaseBatches(this.#gl, stage.batches, !stage.sharedGeometry);
    }
  }

  clear(): void {
    if (this.ready) {
      this.#gl.clear(this.#gl.COLOR_BUFFER_BIT);
    }
  }

  #drawHighlight(frame: GridFrame, linked: GridProgram, bounds: GridBounds | undefined): boolean {
    if (!bounds) {
      return false;
    }
    const current = this.#highlight;
    if (current?.chunk.bounds !== bounds) {
      this.#replaceHighlight(bounds);
    }
    const next = this.#highlight;
    if (!next || !visibleChunk(next.chunk, frame)) {
      return false;
    }
    const gl = this.#gl;
    gl.uniform1i(linked.uniforms.get('highlight') ?? null, 1);
    gl.uniform4f(linked.uniforms.get('highlightColor') ?? null, ...this.highlightPaint.color);
    gl.uniform1f(linked.uniforms.get('highlightWidth') ?? null, this.highlightPaint.width);
    gl.bindVertexArray(next.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
    return true;
  }

  #replaceHighlight(bounds: GridBounds): void {
    const gl = this.#gl;
    const { quad } = this.#assertAvailable(this.#generation);
    const geometry = new Float32Array(GEOMETRY_STRIDE / 4);
    packGridBounds(geometry, 0, bounds);
    const next = createBatch(gl, quad, {
      geometry,
      palette: new Uint8Array(PALETTE_STRIDE),
      chunk: { bounds, first: 0, count: 1 },
    });
    if (this.#highlight) {
      releaseBatches(gl, [this.#highlight], true);
    }
    this.#highlight = next;
  }

  draw(
    frame: GridFrame,
    style: NormalGridStyle,
    filter: number,
    highlight?: GridBounds
  ): Uint8Array | undefined {
    const gl = this.#gl;
    const state = this.#active;
    const resources = this.#resources;
    if (!this.ready || !state || !resources) {
      this.clear();
      return undefined;
    }
    if (!resize(this.canvas, gl, frame)) {
      this.#reportSizeError();
      this.clear();
      return undefined;
    }
    this.#invalidSize = false;
    this.clear();
    const stroke = gridStroke(state.layout.cellSize, frame, style);
    bindGridFrame(gl, resources.shader, frame, stroke);
    bindGridStyle(gl, resources.shader, style, filter);
    const drawn = new Uint8Array(state.batches.length);
    for (const [index, batch] of state.batches.entries()) {
      if (!visibleChunk(batch.chunk, frame, stroke.radius)) {
        continue;
      }
      gl.bindVertexArray(batch.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.chunk.count);
      drawn[index] = 1;
    }
    this.highlighted = this.#drawHighlight(frame, resources.shader, highlight);
    gl.bindVertexArray(null);
    return drawn;
  }

  #reportSizeError(): void {
    if (!this.#invalidSize) {
      this.#invalidSize = true;
      this.notify(
        'error',
        new GridRenderError('GRID_WEBGL', 'Grid canvas size exceeds WebGL limits')
      );
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.canvas.removeEventListener('webglcontextlost', this.#lose);
    this.canvas.removeEventListener('webglcontextrestored', this.#restore);
    if (this.ready) {
      this.#releaseContext();
    }
    this.#disposed = true;
    this.#active = undefined;
    this.#highlight = undefined;
    this.#resources = undefined;
    this.canvas.remove();
  }

  #releaseContext(): void {
    const gl = this.#gl;
    if (this.#active) {
      releaseBatches(gl, this.#active.batches, true);
    }
    if (this.#highlight) {
      releaseBatches(gl, [this.#highlight], true);
    }
    if (this.#resources) {
      gl.deleteProgram(this.#resources.shader.program);
      gl.deleteBuffer(this.#resources.quad);
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

function resize(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, frame: GridFrame): boolean {
  const [width, height] = frame.size;
  const backingWidth = Math.round(width * frame.pixelRatio);
  const backingHeight = Math.round(height * frame.pixelRatio);
  const limit: unknown = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
  if (
    typeof limit !== 'number' ||
    backingWidth < 1 ||
    backingHeight < 1 ||
    Math.max(backingWidth, backingHeight) > limit
  ) {
    return false;
  }
  if (canvas.width !== backingWidth) {
    canvas.width = backingWidth;
  }
  if (canvas.height !== backingHeight) {
    canvas.height = backingHeight;
  }
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  canvas.style.opacity = String(frame.opacity);
  gl.viewport(0, 0, backingWidth, backingHeight);
  return true;
}
