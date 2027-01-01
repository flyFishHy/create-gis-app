import { highlightPaint, type WebGLHighlightStyle } from '../highlight-style.js';
import Flatbush from 'flatbush';
import Layer, { inView } from 'ol/layer/Layer.js';
import type OlMap from 'ol/Map.js';
import BaseEvent from 'ol/events/Event.js';
import type { Pixel } from 'ol/pixel.js';
import { getUid } from 'ol/util.js';
import { packSectors } from './batch.js';
import {
  defaultSectorPaint,
  normalizeConfig,
  normalizeFilter,
  normalizePaint,
  resolveSectorFillColor,
} from './config.js';
import { readFrequency } from './data/values.js';
import { pickSectors } from './picking.js';
import { highlightForRecord, SectorRenderer } from './renderer.js';
import type {
  PrepareConfig,
  PreparedFilter,
  PrepareRequest,
  PrepareResponse,
  SectorPaint,
  SectorSnapshot,
} from './data/snapshot.js';
import type {
  SectorDataInput,
  CellId,
  CellProperties,
  SectorDataStats,
  SectorFilter,
  SectorGeometryOptions,
  SectorLayerOptions,
  SectorPickOptions,
  SectorPickResult,
  SectorPrototypeOptions,
  SectorStyle,
} from './types.js';

interface UpdateState {
  source: number;
  options: SectorLayerOptions;
  config: PrepareConfig;
  filter: PreparedFilter | null;
  paint: SectorPaint;
}

interface PendingUpdate {
  id: number;
  state: UpdateState;
  controller: AbortController;
  resolve: () => void;
  reject: (error: unknown) => void;
}

function copyStyle(style: SectorStyle): SectorStyle {
  if (!style.legend) return { ...style };
  const legend = { ...style.legend };
  Object.assign(legend, { items: legend.items.map((item) => ({ ...item })) });
  return { ...style, legend };
}

function copyGeometry(options: SectorGeometryOptions): SectorGeometryOptions {
  return options.angles ? { ...options, angles: [...options.angles] } : { ...options };
}

class SectorRestoreError extends BaseEvent {
  constructor(readonly error: unknown) {
    super('error');
  }
}

export class SectorWebGLLayer extends Layer {
  private readonly sectorRenderer: SectorRenderer;
  private committed: UpdateState | undefined;
  private desired: UpdateState | undefined;
  private worker: Worker | undefined;
  private pending: PendingUpdate | undefined;
  private requestId = 0;
  private sourceId = 0;
  private layoutId = 0;
  private snapshot: SectorSnapshot | undefined;
  private frequencyObservations: readonly number[] | undefined;
  private pickingIndex: Flatbush | undefined;
  private version = 0;
  private rowById: Map<CellId, number> | undefined;
  private highlightId: CellId | null = null;
  private highlightStable = false;

  constructor(options: SectorLayerOptions | SectorPrototypeOptions) {
    const prototype = 'instances' in options ? options : undefined;
    let initial: UpdateState | undefined;
    if ('fields' in options) {
      const base = {
        ...options,
        fields: { ...options.fields },
        geometry: copyGeometry(options.geometry ?? {}),
        style: copyStyle(options.style ?? {}),
      };
      initial = {
        source: 0,
        options: base,
        config: normalizeConfig(base),
        filter: null,
        paint: normalizePaint(base.style),
      };
    }
    const paint: SectorPaint = initial?.paint ?? {
      fillOpacity: 1,
      width: prototype?.strokeWidth ?? 1,
      color: prototype?.strokeColor ?? [0.2, 0.25, 0.33, 1],
    };
    const origin = prototype?.instances[0]?.center ?? [0, 0];
    const chunks = prototype?.instances.length
      ? [packSectors(prototype.instances, [origin[0], origin[1]])]
      : [];
    const renderer = new SectorRenderer(chunks, paint);
    const highlight = highlightPaint('sector', options.highlightStyle);
    super({
      opacity: options.opacity,
      visible: options.visible,
      zIndex: options.zIndex,
      render: (frame) => renderer.render(frame),
    });
    this.sectorRenderer = renderer;
    this.sectorRenderer.highlightPaint = highlight;
    this.committed = initial;
    this.desired = initial;
    renderer.onRestored = () => this.changed();
    renderer.onLost = () => {
      if (this.pending) this.fail(this.pending, new Error('Sector WebGL context was lost.'));
    };
    renderer.onError = (error) => this.dispatchEvent(new SectorRestoreError(error));
  }

  async setData(data: SectorDataInput): Promise<void> {
    const desired = this.getDesired();
    const input = typeof data === 'string' ? new URL(data, document.baseURI).href : data;
    return this.schedule({ ...desired, source: ++this.sourceId }, input);
  }

  async setGeometry(geometry: Partial<SectorGeometryOptions>): Promise<void> {
    const desired = this.getDesired();
    const options = {
      ...desired.options,
      geometry: { ...desired.options.geometry, ...copyGeometry(geometry) },
    };
    return this.schedule({ ...desired, options, config: normalizeConfig(options) });
  }

  async setStyle(style: Partial<SectorStyle>, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const desired = this.getDesired();
    const options = {
      ...desired.options,
      style: { ...desired.options.style, ...copyStyle(style) },
    };
    const paletteChanged = 'fillColor' in style || 'legend' in style;
    const config = paletteChanged ? normalizeConfig(options) : desired.config;
    const update = this.schedule({
      ...desired,
      options,
      config,
      paint: normalizePaint(options.style),
    });
    const pending = this.pending;
    if (!signal || !pending) return update;
    const abort = () => {
      if (pending === this.pending) this.fail(pending, signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      await update;
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  async setFilter(filter: SectorFilter | null): Promise<void> {
    const desired = this.getDesired();
    return this.schedule({ ...desired, filter: normalizeFilter(filter) });
  }

  private getDesired(): UpdateState {
    if (this.disposed) throw new DOMException('Sector layer is disposed.', 'AbortError');
    if (!this.desired) throw new Error('Sector field mappings are required for dynamic updates.');
    return this.desired;
  }

  private schedule(state: UpdateState, data?: SectorDataInput): Promise<void> {
    const committed = this.committed!;
    const rebuild =
      state.source !== committed.source ||
      state.filter !== committed.filter ||
      state.options.geometry !== committed.options.geometry;
    const recolor =
      state.options.style?.legend !== committed.options.style?.legend ||
      state.config.fill.some((channel, index) => channel !== committed.config.fill[index]);
    const previous = this.pending;
    if (previous) {
      this.pending = undefined;
      const error = new DOMException('Sector update was superseded.', 'AbortError');
      previous.controller.abort(error);
      previous.reject(error);
    }
    if (!state.source || (!rebuild && !recolor)) {
      if (previous)
        this.worker?.postMessage({ type: 'cancel', id: previous.id } satisfies PrepareRequest);
      this.commit(state);
      return Promise.resolve();
    }

    this.desired = state;
    return new Promise<void>((resolve, reject) => {
      const pending = {
        id: ++this.requestId,
        state,
        controller: new AbortController(),
        resolve,
        reject,
      };
      this.pending = pending;
      try {
        const request: PrepareRequest = rebuild
          ? {
              type: 'prepare',
              id: pending.id,
              source: state.source,
              data,
              config: state.config,
              filter: state.filter,
            }
          : {
              type: 'recolor',
              id: pending.id,
              base: this.layoutId,
              palette: { fill: state.config.fill, legend: state.config.legend },
            };
        this.getWorker().postMessage(request);
      } catch (error) {
        this.fail(pending, error);
      }
    });
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./data/sector.worker.js', import.meta.url), {
      type: 'module',
    });
    this.worker = worker;
    const onError = (error: Error) => {
      if (this.worker !== worker) return;
      worker.terminate();
      this.worker = undefined;
      if (this.pending) this.fail(this.pending, error);
    };
    worker.onerror = (event) => onError(new Error(event.message || 'Sector Worker failed.'));
    worker.onmessageerror = () => onError(new Error('Could not receive the sector update.'));
    worker.onmessage = (event: MessageEvent<PrepareResponse>) => {
      const pending = this.pending;
      if (this.worker === worker && pending?.id === event.data.id) {
        void this.applyResponse(worker, pending, event.data);
      }
    };
    return worker;
  }

  private async applyResponse(
    worker: Worker,
    pending: PendingUpdate,
    result: PrepareResponse
  ): Promise<void> {
    const {
      state,
      controller: { signal },
    } = pending;
    try {
      if ('error' in result) throw new Error(result.error);
      if ('recolor' in result) {
        const previous = this.snapshot!;
        const { colors, representativeRow } = result.recolor;
        const chunks = previous.chunks.map((chunk, i) => ({ ...chunk, colors: colors[i] }));
        const upload = await this.sectorRenderer.stageColors(colors, signal);
        try {
          signal.throwIfAborted();
          this.sectorRenderer.replaceColors(chunks, upload);
          this.snapshot = { ...previous, chunks, representativeRow };
        } finally {
          upload?.dispose();
        }
      } else {
        const sameSource = state.source === this.committed?.source;
        const records = result.records ?? this.snapshot?.records;
        if (!records) throw new Error('Sector records are unavailable.');
        const snapshot = { ...result.snapshot, records };
        const index = snapshot.indexBuffer ? Flatbush.from(snapshot.indexBuffer) : undefined;
        const batch = await this.sectorRenderer.stageGeometry(snapshot.chunks, signal);
        let activated = false;
        try {
          signal.throwIfAborted();
          const selected = this.highlightId;
          const row =
            selected !== null && (sameSource || this.highlightStable)
              ? records.findIndex(
                  (record) => record.id === selected && (sameSource || record.stableId)
                )
              : -1;
          const highlight = highlightForRecord(snapshot, row);
          this.sectorRenderer.replace(snapshot.chunks, batch, highlight);
          activated = true;
          this.snapshot = snapshot;
          this.pickingIndex = index;
          if (!sameSource) {
            this.rowById = undefined;
            this.frequencyObservations = undefined;
          }
          this.highlightId = highlight ? selected : null;
          this.highlightStable = !!highlight && records[row].stableId;
          this.layoutId = pending.id;
          worker.postMessage({ type: 'commit', id: pending.id } satisfies PrepareRequest);
        } finally {
          if (!activated) batch?.dispose();
        }
      }
    } catch (error) {
      if (this.pending === pending) this.fail(pending, error);
      return;
    }
    this.pending = undefined;
    pending.resolve();
    this.commit(state);
  }

  private commit(state: UpdateState): void {
    this.committed = state;
    this.desired = state;
    this.sectorRenderer.setPaint(state.paint);
    if (this.snapshot) this.version++;
    this.changed();
  }

  private fail(pending: PendingUpdate, error: unknown): void {
    this.pending = undefined;
    this.desired = this.committed;
    pending.controller.abort(error);
    pending.reject(error);
    this.worker?.postMessage({ type: 'cancel', id: pending.id } satisfies PrepareRequest);
  }

  getDataStats(): Readonly<SectorDataStats> | undefined {
    return this.snapshot?.stats;
  }

  getBaseStyle(): Readonly<Omit<SectorStyle, 'legend'>> | undefined {
    if (!this.committed) return undefined;
    const style = this.committed.options.style;
    return Object.freeze({
      fillColor: resolveSectorFillColor(style),
      fillOpacity: style?.fillOpacity ?? defaultSectorPaint.fillOpacity,
      strokeColor: style?.strokeColor ?? defaultSectorPaint.strokeColor,
      strokeOpacity: style?.strokeOpacity ?? defaultSectorPaint.strokeOpacity,
      strokeWidth: style?.strokeWidth ?? defaultSectorPaint.strokeWidth,
    });
  }

  getFrequencyValues(): readonly number[] {
    const field = this.committed?.config.fields.frequency;
    if (!field || !this.snapshot) return [];
    const frequencies = new Set<number>();
    for (const record of this.snapshot.records) {
      const frequency = readFrequency(record.properties[field]);
      if (frequency !== undefined) frequencies.add(frequency);
    }
    return Object.freeze([...frequencies].sort((a, b) => a - b));
  }

  /** Normalized frequency per accepted source record, in source order. */
  getFrequencyObservations(): readonly number[] | undefined {
    const field = this.committed?.config.fields.frequency;
    if (!field || !this.snapshot) {
      return undefined;
    }
    if (!this.frequencyObservations) {
      const values: number[] = [];
      for (const { properties } of this.snapshot.records) {
        const frequency = readFrequency(properties[field]);
        if (frequency !== undefined) {
          values.push(frequency);
        }
      }
      this.frequencyObservations = Object.freeze(values);
    }
    return this.frequencyObservations;
  }

  getRecord(recordId: CellId): Readonly<CellProperties> | undefined {
    const row = this.findRow(recordId);
    return row === undefined ? undefined : this.snapshot?.records[row].properties;
  }

  pick(map: OlMap, pixel: Pixel, options: SectorPickOptions = {}): SectorPickResult {
    const tolerance = options.hitTolerance ?? 3;
    if (!Number.isFinite(tolerance) || tolerance < 0) {
      throw new RangeError('Sector hitTolerance must be finite and non-negative.');
    }
    const frame = this.sectorRenderer.getDrawnFrame();
    const version = this.version;
    if (
      !frame ||
      !this.snapshot ||
      !this.pickingIndex ||
      map !== this.getMapInternal() ||
      !map.getTarget() ||
      frame.view.mapId !== getUid(map)
    ) {
      return { version, hits: [] };
    }

    const state = map
      .getLayerGroup()
      .getLayerStatesArray()
      .find(({ layer }) => layer === this);
    if (!state || state.opacity <= 0 || !inView(state, map.getView().getState())) {
      return { version, hits: [] };
    }
    const hits = pickSectors(
      this.snapshot,
      this.pickingIndex,
      frame,
      pixel,
      tolerance,
      this.sectorRenderer.getPickStrokeWidth(),
      options.overlap,
      this.committed?.paint.fillOpacity
    );
    return { version, hits };
  }

  /** Redraw the selection pass without invalidating data or the palette. */
  setHighlightStyle(style: WebGLHighlightStyle | null): void {
    this.sectorRenderer.highlightPaint = highlightPaint('sector', style);
    this.changed();
  }

  setHighlight(recordId: CellId | null): void {
    if (recordId === this.highlightId || !this.snapshot) return;
    const row = recordId === null ? -1 : (this.findRow(recordId) ?? -1);
    const highlight = highlightForRecord(this.snapshot, row);
    if (!highlight && this.highlightId === null) return;
    this.sectorRenderer.setHighlight(highlight);
    this.highlightId = highlight ? recordId : null;
    this.highlightStable = !!highlight && this.snapshot.records[row].stableId;
    this.changed();
  }

  override unrender(): void {
    this.sectorRenderer.clearDrawnFrame();
    super.unrender();
  }

  private findRow(recordId: CellId): number | undefined {
    if (this.snapshot && !this.rowById) {
      const lookup = new Map<CellId, number>();
      this.snapshot.records.forEach(({ id }, row) => lookup.set(id, row));
      this.rowById = lookup;
    }
    return this.rowById?.get(recordId);
  }

  protected override disposeInternal(): void {
    if (this.pending)
      this.fail(this.pending, new DOMException('Sector layer is disposed.', 'AbortError'));
    this.worker?.terminate();
    this.worker = undefined;
    this.committed = undefined;
    this.desired = undefined;
    this.snapshot = undefined;
    this.frequencyObservations = undefined;
    this.pickingIndex = undefined;
    this.rowById = undefined;
    this.highlightId = null;
    this.sectorRenderer.dispose();
    super.disposeInternal();
  }
}
