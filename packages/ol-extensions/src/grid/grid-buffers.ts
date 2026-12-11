import type { GridChunk } from './layout.js';
import { GEOMETRY_STRIDE } from './layout.js';
import {
  COLOR_OFFSET,
  EDGE_FLAGS_OFFSET,
  PALETTE_STRIDE,
  RULE_OFFSET,
} from './grid-palette-format.js';
import { GridRenderError } from './types.js';

export interface GridBatch {
  readonly geometry: WebGLBuffer;
  readonly palette: WebGLBuffer;
  readonly vao: WebGLVertexArrayObject;
  readonly chunk: GridChunk;
}

interface Upload {
  readonly chunk: GridChunk;
  readonly geometry: WebGLBuffer | Float32Array;
  readonly palette: Uint8Array;
}

export function checkedUpload(
  gl: WebGL2RenderingContext,
  data: AllowSharedBufferSource,
  usage = gl.STATIC_DRAW
): WebGLBuffer {
  const buffer = gl.createBuffer();
  if (!buffer) {
    throw new GridRenderError('GRID_WEBGL', 'Cannot allocate a grid buffer');
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, usage);
  const error = gl.getError();
  if (error !== gl.NO_ERROR) {
    gl.deleteBuffer(buffer);
    throw new GridRenderError('GRID_WEBGL', 'Grid buffer upload failed with GL error ' + error);
  }
  return buffer;
}

function bindAttributes(
  gl: WebGL2RenderingContext,
  quad: WebGLBuffer,
  geometry: WebGLBuffer,
  palette: WebGLBuffer
): void {
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, geometry);
  for (const slot of [1, 2]) {
    gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, GEOMETRY_STRIDE, (slot - 1) * 16);
    gl.vertexAttribDivisor(slot, 1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, palette);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, PALETTE_STRIDE, COLOR_OFFSET);
  gl.vertexAttribDivisor(3, 1);
  for (const [slot, offset] of [
    [4, RULE_OFFSET],
    [5, EDGE_FLAGS_OFFSET],
  ]) {
    gl.enableVertexAttribArray(slot);
    gl.vertexAttribIPointer(slot, 1, gl.UNSIGNED_INT, PALETTE_STRIDE, offset);
    gl.vertexAttribDivisor(slot, 1);
  }
}

function uploadGeometry(gl: WebGL2RenderingContext, geometry: Upload['geometry']): WebGLBuffer {
  return geometry instanceof Float32Array ? checkedUpload(gl, geometry) : geometry;
}

export function createBatch(
  gl: WebGL2RenderingContext,
  quad: WebGLBuffer,
  upload: Upload
): GridBatch {
  const geometry = uploadGeometry(gl, upload.geometry);
  let palette: WebGLBuffer | undefined;
  let vao: WebGLVertexArrayObject | null = null;
  try {
    palette = checkedUpload(gl, upload.palette);
    vao = gl.createVertexArray();
    if (!vao) {
      throw new GridRenderError('GRID_WEBGL', 'Cannot allocate a grid vertex array');
    }
    gl.bindVertexArray(vao);
    bindAttributes(gl, quad, geometry, palette);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) {
      throw new GridRenderError('GRID_WEBGL', 'Cannot configure grid vertex attributes: ' + error);
    }
    return { geometry, palette, vao, chunk: upload.chunk };
  } catch (error) {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(palette ?? null);
    if (upload.geometry instanceof Float32Array) {
      gl.deleteBuffer(geometry);
    }
    throw error;
  } finally {
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
}

export function releaseBatches(
  gl: WebGL2RenderingContext,
  batches: readonly GridBatch[],
  withGeometry: boolean
): void {
  for (const batch of batches) {
    gl.deleteVertexArray(batch.vao);
    gl.deleteBuffer(batch.palette);
    if (withGeometry) {
      gl.deleteBuffer(batch.geometry);
    }
  }
}
