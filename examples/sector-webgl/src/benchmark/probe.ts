import type {
  PrepareResponse,
  SectorChunk,
} from '../../../../packages/ol-extensions/src/sector/data/snapshot.js';

type Snapshot = Extract<PrepareResponse, { snapshot: unknown }>['snapshot'];

export function probeWorker() {
  const NativeWorker = Worker;
  const live = new Set<Worker>();
  const probe = {
    last: undefined as { response: PrepareResponse; receivedAt: number } | undefined,
    cloneMs: 0,
    get live() {
      return live.size;
    },
    close() {
      window.Worker = NativeWorker;
      probe.last = undefined;
    },
  };
  window.Worker = class extends NativeWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      live.add(this);
      this.addEventListener('message', (event: MessageEvent<PrepareResponse>) => {
        probe.last = { response: event.data, receivedAt: performance.now() };
      });
    }

    override postMessage(message: unknown, options?: Transferable[] | StructuredSerializeOptions) {
      const start = performance.now();
      if (Array.isArray(options)) super.postMessage(message, options);
      else super.postMessage(message, options);
      probe.cloneMs += performance.now() - start;
    }

    override terminate() {
      live.delete(this);
      super.terminate();
    }
  };
  return probe;
}

export function snapshotBytes(snapshot: Snapshot): number {
  const columns = [
    snapshot.frequency,
    snapshot.azimuth,
    snapshot.ringIndex,
    snapshot.representativeRow,
    snapshot.recordOffsets,
    snapshot.recordRows,
    snapshot.recordInstances,
  ];
  return (
    columns.reduce((sum, column) => sum + column.buffer.byteLength, 0) +
    (snapshot.indexBuffer?.byteLength ?? 0) +
    snapshot.chunks.reduce(
      (sum: number, chunk: SectorChunk) =>
        sum + chunk.geometry.byteLength + chunk.colors.byteLength,
      0
    )
  );
}

export function probeWebGL() {
  const prototype = WebGL2RenderingContext.prototype;
  const restorers: (() => void)[] = [];
  const buffers = new Map<WebGLBuffer, number>();
  const vaos = new Set<WebGLVertexArrayObject>();
  let context: WebGL2RenderingContext | undefined;
  let bound: WebGLBuffer | null = null;
  let bufferBytes = 0;
  let peakBytes = 0;
  const totals = {
    uploads: 0,
    bytes: 0,
    geometryBytes: 0,
    colorBytes: 0,
    createdBuffers: 0,
    createdVaos: 0,
  };
  const frame = { draws: 0, instances: 0 };
  const lost = () => {
    buffers.clear();
    vaos.clear();
    bound = null;
    bufferBytes = 0;
  };
  const rememberContext = (gl: WebGL2RenderingContext) => {
    if (context) return;
    context = gl;
    gl.canvas.addEventListener('webglcontextlost', lost);
  };

  function wrap(
    name: keyof WebGL2RenderingContext,
    onCall: (gl: WebGL2RenderingContext, args: unknown[], result: unknown) => void
  ) {
    const original = prototype[name] as (...args: unknown[]) => unknown;
    Reflect.set(prototype, name, function (this: WebGL2RenderingContext, ...args: unknown[]) {
      rememberContext(this);
      const result = original.apply(this, args);
      onCall(this, args, result);
      return result;
    });
    restorers.push(() => Reflect.set(prototype, name, original));
  }
  function recordUpload(source: unknown, length?: number) {
    const bytes =
      typeof source === 'number' ? source : ArrayBuffer.isView(source) ? source.byteLength : 0;
    const uploaded =
      length && ArrayBuffer.isView(source) && 'BYTES_PER_ELEMENT' in source
        ? length * Number(source.BYTES_PER_ELEMENT)
        : bytes;
    totals.uploads++;
    totals.bytes += uploaded;
    if (source instanceof Float32Array) totals.geometryBytes += uploaded;
    if (source instanceof Uint8Array) totals.colorBytes += uploaded;
    return bytes;
  }
  wrap('bindBuffer', (gl, [target, buffer]) => {
    if (target === gl.ARRAY_BUFFER) bound = buffer as WebGLBuffer | null;
  });
  wrap('createBuffer', (_gl, _args, result) => {
    if (result) {
      buffers.set(result as WebGLBuffer, 0);
      totals.createdBuffers++;
    }
  });
  wrap('deleteBuffer', (_gl, [buffer]) => {
    bufferBytes -= buffers.get(buffer as WebGLBuffer) ?? 0;
    buffers.delete(buffer as WebGLBuffer);
    if (bound === buffer) bound = null;
  });
  wrap('bufferData', (_gl, [, source, , , length]) => {
    const bytes = recordUpload(source, length as number | undefined);
    if (bound) {
      bufferBytes += bytes - (buffers.get(bound) ?? 0);
      buffers.set(bound, bytes);
      peakBytes = Math.max(peakBytes, bufferBytes);
    }
  });
  wrap('bufferSubData', (_gl, [, , source, , length]) =>
    recordUpload(source, length as number | undefined)
  );
  wrap('createVertexArray', (_gl, _args, result) => {
    if (result) {
      vaos.add(result as WebGLVertexArrayObject);
      totals.createdVaos++;
    }
  });
  wrap('deleteVertexArray', (_gl, [vao]) => vaos.delete(vao as WebGLVertexArrayObject));
  wrap('drawArraysInstanced', (_gl, [, , , instances]) => {
    frame.draws++;
    frame.instances += instances as number;
  });

  return {
    get context() {
      return context;
    },
    total: () => ({ ...totals, liveBuffers: buffers.size, liveVaos: vaos.size, bufferBytes }),
    resetPeak() {
      peakBytes = bufferBytes;
    },
    get peakBytes() {
      return peakBytes;
    },
    takeFrame() {
      const result = { ...frame };
      frame.draws = 0;
      frame.instances = 0;
      return result;
    },
    close() {
      for (const restore of restorers) restore();
      context?.canvas.removeEventListener('webglcontextlost', lost);
    },
  };
}

interface TimerExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

export function gpuTimer(gl: WebGL2RenderingContext | undefined) {
  const ext: TimerExtension | null | undefined = gl?.getExtension(
    'EXT_disjoint_timer_query_webgl2'
  );
  const queries: WebGLQuery[] = [];
  let active = false;
  let dropped = 0;
  const times: number[] = [];
  return {
    supported: !!ext,
    times,
    get dropped() {
      return dropped;
    },
    poll() {
      if (!gl || !ext) return;
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        dropped += queries.length;
        for (const query of queries.splice(0)) gl.deleteQuery(query);
        return;
      }
      while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
        const query = queries.shift()!;
        times.push(Number(gl.getQueryParameter(query, gl.QUERY_RESULT)) / 1e6);
        gl.deleteQuery(query);
      }
    },
    begin(sample: number) {
      if (!gl || !ext || sample % 8 || queries.length >= 8) return;
      const query = gl.createQuery();
      if (!query) return;
      queries.push(query);
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      active = true;
    },
    end() {
      if (gl && ext && active) gl.endQuery(ext.TIME_ELAPSED_EXT);
      active = false;
    },
    close() {
      dropped += queries.length;
      for (const query of queries.splice(0)) gl?.deleteQuery(query);
    },
  };
}
