import type { SectorChunk } from './data/snapshot.js';
import {
  emptySectorExtent,
  extendExtent,
  sectorGeometryStride,
  writeSectorCenter,
  writeSectorExtent,
} from './geometry.js';
import type { SectorInstance } from './types.js';
import { fragmentShader, vertexShader } from './shaders.js';

const uniformNames = [
  'worldToPixel',
  'anchor',
  'viewport',
  'resolution',
  'fillOpacity',
  'strokeWidth',
  'strokeColor',
  'hasClip',
  'clip',
] as const;

const geometryAttributes = [
  [1, 2, 0],
  [2, 1, 2],
  [3, 2, 3],
  [4, 1, 5],
  [6, 2, 6],
] as const;

interface RenderChunk {
  vao: WebGLVertexArrayObject;
  origin: SectorChunk['origin'];
  extent: SectorChunk['extent'];
  count: number;
  colorBuffer: WebGLBuffer;
}

export interface SectorBatch {
  readonly program: WebGLProgram;
  readonly chunks: readonly {
    vao: WebGLVertexArrayObject;
    origin: SectorChunk['origin'];
    extent: SectorChunk['extent'];
    count: number;
  }[];
  readonly highlightVao: WebGLVertexArrayObject;
  readonly uniforms: Record<(typeof uniformNames)[number], WebGLUniformLocation | null>;
  uploadHighlight(geometry: Float32Array): void;
  stageColors(colors: readonly Uint8Array[], signal: AbortSignal): Promise<ColorUpload>;
  dispose(): void;
}

export interface ColorUpload {
  apply(): void;
  dispose(): void;
}

export function packSectors(
  instances: readonly SectorInstance[],
  origin: readonly [number, number]
): SectorChunk {
  const geometry = new Float32Array(instances.length * sectorGeometryStride);
  const colors = new Uint8Array(instances.length * 4);
  const extent = emptySectorExtent();
  const instanceExtent = emptySectorExtent();
  instances.forEach(({ center, radius, azimuth, angle, color }, index) => {
    if (
      !center.every(Number.isFinite) ||
      !Number.isFinite(azimuth) ||
      !(Math.fround(radius) > 0 && Number.isFinite(Math.fround(radius))) ||
      !(angle > 0 && angle <= 180) ||
      color.some((channel) => !(channel >= 0 && channel <= 1))
    ) {
      throw new RangeError(`Invalid sector at index ${index}.`);
    }
    const radians = (azimuth % 360) * (Math.PI / 180);
    const offset = index * sectorGeometryStride;
    writeSectorCenter(geometry, offset, center[0] - origin[0], center[1] - origin[1]);
    geometry.set(
      [radius, Math.sin(radians), Math.cos(radians), angle * (Math.PI / 360)],
      offset + 2
    );
    colors.set(
      color.map((value) => Math.round(value * 255)),
      index * 4
    );
    writeSectorExtent(instanceExtent, origin, geometry, offset);
    extendExtent(extent, instanceExtent);
  });
  return { origin, extent, start: 0, geometry, colors };
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Could not allocate sector shader.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  const log = gl.getShaderInfoLog(shader);
  gl.deleteShader(shader);
  throw new Error(`Could not compile sector shader: ${log}`);
}

function linkProgram(gl: WebGL2RenderingContext, program: WebGLProgram): void {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexShader);
  try {
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentShader);
    try {
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      gl.detachShader(program, vertex);
      gl.detachShader(program, fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(`Could not link sector program: ${gl.getProgramInfoLog(program)}`);
      }
    } finally {
      gl.deleteShader(fragment);
    }
  } finally {
    gl.deleteShader(vertex);
  }
}

export function createBatch(gl: WebGL2RenderingContext, data: readonly SectorChunk[]): SectorBatch {
  const work = buildBatch(gl, data);
  for (let step = work.next(); ; step = work.next()) {
    if (step.done) return step.value;
  }
}

export function stageBatch(
  gl: WebGL2RenderingContext,
  data: readonly SectorChunk[],
  signal: AbortSignal
): Promise<SectorBatch> {
  return uploadInBatches(buildBatch(gl, data), signal);
}

async function uploadInBatches<T>(work: Generator<void, T>, signal: AbortSignal): Promise<T> {
  try {
    let start = performance.now();
    for (;;) {
      signal.throwIfAborted();
      const step = work.next();
      if (step.done) return step.value;
      if (performance.now() - start >= 4) {
        await waitForUploadSlice(signal);
        start = performance.now();
      }
    }
  } finally {
    work.return(undefined as T);
  }
}

function waitForUploadSlice(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, 0);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function bindColors(gl: WebGL2RenderingContext, buffer: WebGLBuffer): void {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(5);
  gl.vertexAttribPointer(5, 4, gl.UNSIGNED_BYTE, true, 0, 0);
  gl.vertexAttribDivisor(5, 1);
}

function bindGeometry(gl: WebGL2RenderingContext): void {
  for (const [location, size, offset] of geometryAttributes) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, sectorGeometryStride * 4, offset * 4);
    gl.vertexAttribDivisor(location, 1);
  }
}

function* buildBatch(
  gl: WebGL2RenderingContext,
  data: readonly SectorChunk[]
): Generator<void, SectorBatch> {
  const program = gl.createProgram();
  const quad = gl.createBuffer();
  const buffers = new Set<WebGLBuffer>();
  const vaos: WebGLVertexArrayObject[] = [];
  const dispose = () => {
    for (const vao of vaos) gl.deleteVertexArray(vao);
    for (const buffer of buffers) gl.deleteBuffer(buffer);
    gl.deleteBuffer(quad);
    gl.deleteProgram(program);
  };

  let complete = false;
  try {
    if (!program || !quad) {
      throw new Error('Could not allocate sector GL resources.');
    }
    linkProgram(gl, program);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const makeVao = () => {
      const vao = gl.createVertexArray();
      if (!vao) throw new Error('Could not allocate sector VAO.');
      vaos.push(vao);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      return vao;
    };
    const makeBuffer = () => {
      const buffer = gl.createBuffer();
      if (!buffer) throw new Error('Could not allocate sector instance buffer.');
      buffers.add(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      return buffer;
    };

    const chunks: RenderChunk[] = [];
    for (const { origin, extent, geometry, colors } of data) {
      const vao = makeVao();
      makeBuffer();
      gl.bufferData(gl.ARRAY_BUFFER, geometry, gl.STATIC_DRAW);
      bindGeometry(gl);
      const colorBuffer = makeBuffer();
      gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
      bindColors(gl, colorBuffer);
      chunks.push({ origin, extent, vao, count: colors.length / 4, colorBuffer });
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      yield;
    }
    const highlightVao = makeVao();
    const highlightBuffer = makeBuffer();
    gl.bufferData(gl.ARRAY_BUFFER, sectorGeometryStride * 4, gl.DYNAMIC_DRAW);
    bindGeometry(gl);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw new Error(`Could not initialize sector buffers: ${error}`);

    const uniforms = Object.fromEntries(
      uniformNames.map((name) => [name, gl.getUniformLocation(program, `u_${name}`)])
    ) as SectorBatch['uniforms'];
    complete = true;
    return {
      program,
      chunks,
      highlightVao,
      uniforms,
      uploadHighlight(geometry) {
        gl.bindBuffer(gl.ARRAY_BUFFER, highlightBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, geometry);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
      },
      stageColors: (colors, signal) =>
        uploadInBatches(buildColorUpload(gl, chunks, buffers, colors), signal),
      dispose,
    };
  } finally {
    if (!complete) {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      dispose();
    }
  }
}

function* buildColorUpload(
  gl: WebGL2RenderingContext,
  chunks: readonly RenderChunk[],
  owned: Set<WebGLBuffer>,
  colors: readonly Uint8Array[]
): Generator<void, ColorUpload> {
  if (colors.length !== chunks.length) throw new Error('Sector color layout changed.');
  const buffers: WebGLBuffer[] = [];
  let complete = false;
  let applied = false;
  const dispose = () => {
    if (!applied) for (const buffer of buffers.splice(0)) gl.deleteBuffer(buffer);
  };

  try {
    for (let i = 0; i < chunks.length; i++) {
      if (colors[i].length !== chunks[i].count * 4) throw new Error('Sector color count changed.');
      const buffer = gl.createBuffer();
      if (!buffer) throw new Error('Could not allocate sector color buffer.');
      buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, colors[i], gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      yield;
    }
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Could not stage sector colors.');
    const rebind = (useStaged: boolean) => {
      chunks.forEach((chunk, i) => {
        gl.bindVertexArray(chunk.vao);
        bindColors(gl, useStaged ? buffers[i] : chunk.colorBuffer);
      });
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    };
    complete = true;
    return {
      apply() {
        rebind(true);
        if (gl.getError() !== gl.NO_ERROR) {
          if (!gl.isContextLost()) rebind(false);
          throw new Error('Could not activate sector colors.');
        }
        chunks.forEach((chunk, i) => {
          gl.deleteBuffer(chunk.colorBuffer);
          owned.delete(chunk.colorBuffer);
          chunk.colorBuffer = buffers[i];
          owned.add(chunk.colorBuffer);
        });
        applied = true;
      },
      dispose,
    };
  } finally {
    if (!complete) dispose();
  }
}
