import { highlightPaint, type WebGLHighlightStyle } from '../highlight-style.js';
import Layer, { inView } from 'ol/layer/Layer.js';
import BaseEvent from 'ol/events/Event.js';
import { getUid } from 'ol/util.js';
import type OlMap from 'ol/Map.js';
import type { FrameState } from 'ol/Map.js';
import type { Pixel } from 'ol/pixel.js';
import type {
  GridAggregateOptions,
  GridBounds,
  GridCellIndex,
  GridResult,
} from '@gis-kit/spatial-analysis';
import type { GridWorkerInput, GridWorkerRunOptions } from '@gis-kit/spatial-analysis/worker';
import { expandBounds, gridStroke, intersectsWorld, readGridFrame } from './grid-frame.js';
import type { GridFrame } from './grid-frame.js';
import { cellPaint, gridFeatureKey, pickGrid } from './grid-picking.js';
import { gridCell, gridCellMembers, metricFields, observations } from './grid-result.js';
import { GridState } from './grid-state.js';
import { rowBounds } from './layout.js';
import { GridRenderError } from './types.js';
import type { GridDiagnostics, GridLayerOptions, GridPickResult, GridStyle } from './types.js';

interface DrawnGrid {
  readonly frame: GridFrame;
  readonly chunks: Uint8Array;
  readonly version: number;
  readonly renderMs: number;
  readonly highlighted: boolean;
}

class GridLayerErrorEvent extends BaseEvent {
  constructor(readonly error: unknown) {
    super('error');
  }
}

function pixelLimit(ratio: number | undefined): number {
  if (ratio === undefined) {
    return Infinity;
  }
  if (!Number.isFinite(ratio) || ratio <= 0) {
    throw new GridRenderError(
      'GRID_INVALID_STYLE',
      'maxPixelRatio must be a positive finite number'
    );
  }
  return ratio;
}

function arraysMatch(
  left: readonly number[] | undefined,
  right: readonly number[] | undefined
): boolean {
  if (!left || !right) {
    return left === right;
  }
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function viewCurrent(frame: GridFrame, map: OlMap): boolean {
  const view = map.getView().getState();
  return (
    frame.mapId === getUid(map) &&
    view.projection.getCode() === 'EPSG:3857' &&
    frame.rotation === view.rotation &&
    frame.resolution === view.resolution &&
    arraysMatch(frame.size, map.getSize()) &&
    arraysMatch(frame.center, view.center)
  );
}

function validCell(index: GridCellIndex | null): index is GridCellIndex {
  return !!index && Number.isSafeInteger(index.ix) && Number.isSafeInteger(index.iy);
}

function cellInLayer(map: OlMap, layer: Layer, bounds: GridBounds): boolean {
  const view = map.getView().getState();
  const state = map
    .getLayerGroup()
    .getLayerStatesArray()
    .find((item) => item.layer === layer);
  if (!state || state.opacity <= 0 || !inView(state, view)) {
    return false;
  }
  if (!state.extent) {
    return true;
  }
  const [west, south, east, north] = state.extent;
  return intersectsWorld([west, south, east, north], bounds);
}

export class GridWebGLLayer extends Layer {
  readonly #state: GridState;
  readonly #maxPixelRatio: number;
  #drawn?: DrawnGrid;
  #highlight?: { index: GridCellIndex; bounds: GridBounds };
  #cache?: {
    field: string;
    observations: readonly (number | null)[];
    distinct?: readonly number[];
  };
  #dataVersion?: number;
  #projectionError = false;
  #committedAt?: number;
  #firstDrawMs?: number;

  constructor(options: GridLayerOptions = {}) {
    const maxPixelRatio = pixelLimit(options.render?.maxPixelRatio);
    const highlight = highlightPaint('grid', options.highlightStyle);
    super({
      visible: options.visible,
      opacity: options.opacity,
      zIndex: options.zIndex,
      render: (frame) => this.#renderGrid(frame),
    });
    this.#maxPixelRatio = maxPixelRatio;
    this.#state = new GridState(
      getUid(this),
      options.style,
      () => this.#invalidate(),
      (error) => this.#emit(error)
    );
    this.#state.renderer.highlightPaint = highlight;
  }

  get #result(): GridResult | undefined {
    return this.#state.snapshot?.result;
  }

  setData(
    input: GridWorkerInput,
    options: GridAggregateOptions,
    run?: GridWorkerRunOptions
  ): Promise<void> {
    return this.#state.setData(input, options, run);
  }

  setResult(result: GridResult, signal?: AbortSignal): Promise<void> {
    return this.#state.setResult(result, signal);
  }

  setStyle(patch: Partial<GridStyle>, signal?: AbortSignal): Promise<void> {
    return this.#state.setStyle(patch, signal);
  }

  setLegendFilter(ruleId: string | undefined): void {
    this.#state.setFilter(ruleId);
  }

  getLegendFilter(): string | undefined {
    return this.#state.snapshot?.filterId;
  }

  getBaseStyle(): Readonly<Required<Omit<GridStyle, 'legend'>>> {
    return this.#state.style.base;
  }

  getDataStats(): Readonly<GridResult['stats']> | undefined {
    const stats = this.#result?.stats;
    return stats && { ...stats };
  }

  getDiagnostics(): GridDiagnostics {
    const drawn = this.#drawn;
    const data = this.#state.snapshot;
    let drawCalls = Number(!!drawn?.highlighted);
    let submittedInstances = drawCalls;
    drawn?.chunks.forEach((active, index) => {
      if (active && data) {
        drawCalls++;
        submittedInstances += data.layout.chunks[index].count;
      }
    });
    return {
      load: this.#state.timings,
      firstDrawMs: this.#firstDrawMs,
      renderMs: drawn?.renderMs,
      drawCalls,
      submittedInstances,
      geometryBytes: data?.layout.geometry.byteLength ?? 0,
      paletteBytes: data?.palette.byteLength ?? 0,
    };
  }

  getGridBounds(): GridBounds | null | undefined {
    const bounds = this.#result?.bounds;
    return bounds ? [...bounds] : bounds;
  }

  getMetricFields(): readonly string[] {
    return metricFields(this.#result);
  }

  getFieldValues(field: string): readonly number[] {
    this.getFieldObservations(field);
    const cached = this.#cache;
    if (cached?.field !== field) {
      return [];
    }
    cached.distinct ??= Object.freeze([
      ...new Set(cached.observations.filter((item): item is number => item !== null)),
    ]);
    return cached.distinct;
  }

  getFieldObservations(field: string): readonly (number | null)[] | undefined {
    if (this.#cache?.field === field) {
      return this.#cache.observations;
    }
    const next = observations(this.#result, field);
    this.#cache = next ? { field, observations: Object.freeze(next) } : undefined;
    return this.#cache?.observations;
  }

  getCell(index: GridCellIndex) {
    return gridCell(this.#result, index);
  }

  getCellMembers(index: GridCellIndex): Uint32Array | undefined {
    return gridCellMembers(this.#result, index);
  }

  canSelectCell(index: GridCellIndex, featureKey: string | undefined): boolean {
    const snapshot = this.#state.snapshot;
    const map = this.getMapInternal();
    if (!snapshot || !map || featureKey !== gridFeatureKey(snapshot, index)) {
      return false;
    }
    const row = this.#state.visibleRow(index);
    if (row === undefined) {
      return false;
    }
    const bounds = rowBounds(snapshot.result, row);
    const { fill, stroke } = cellPaint(snapshot, row);
    const scale = 1 / map.getView().getState().resolution;
    const cssUnits = [scale, scale] as const;
    const pixelRatio = Math.min(map.getPixelRatio(), this.#maxPixelRatio);
    const { radius } = gridStroke(
      snapshot.layout.cellSize,
      { cssUnits, pixelRatio },
      snapshot.style
    );
    return (
      (fill || (stroke && radius > 0)) &&
      cellInLayer(map, this, expandBounds(bounds, cssUnits, radius))
    );
  }

  pick(map: OlMap, pixel: Pixel): GridPickResult {
    const drawn = this.#drawn;
    const snapshot = this.#state.snapshot;
    const version = this.#state.renderVersion;
    if (!drawn || !snapshot || !this.#isCurrentFrame(map, drawn)) {
      return { version, hits: [] };
    }
    const hit = pickGrid(snapshot, drawn.frame, drawn.chunks, pixel);
    return { version, hits: hit ? [hit] : [] };
  }

  #isCurrentFrame(map: OlMap, drawn: DrawnGrid): boolean {
    if (
      !this.#state.renderer.ready ||
      map !== this.getMapInternal() ||
      !map.getTarget() ||
      drawn.version !== this.#state.renderVersion ||
      !viewCurrent(drawn.frame, map)
    ) {
      return false;
    }
    const state = map
      .getLayerGroup()
      .getLayerStatesArray()
      .find((item) => item.layer === this);
    return (
      !!state &&
      state.opacity === drawn.frame.opacity &&
      inView(state, map.getView().getState()) &&
      arraysMatch(state.extent, drawn.frame.clip)
    );
  }

  /** Redraw the selection pass without invalidating data or the palette. */
  setHighlightStyle(style: WebGLHighlightStyle | null): void {
    this.#state.renderer.highlightPaint = highlightPaint('grid', style);
    this.changed();
  }

  setHighlight(index: GridCellIndex | null): void {
    const before = this.#highlight?.index;
    if (before && index?.ix === before.ix && index.iy === before.iy) {
      return;
    }
    const bounds = validCell(index) ? this.#state.highlightBounds(index) : undefined;
    this.#highlight = index && bounds ? { index: { ...index }, bounds } : undefined;
    this.#notifyChange();
  }

  cancelPending(): void {
    this.#state.cancel();
  }

  #boundsForHighlight(frame: GridFrame): GridBounds | undefined {
    const highlight = this.#highlight;
    const snapshot = this.#state.snapshot;
    if (!highlight || !snapshot) {
      return undefined;
    }
    const row = this.#state.visibleRow(highlight.index);
    if (row === undefined) {
      return undefined;
    }
    const { fill, stroke } = cellPaint(snapshot, row);
    const wide = gridStroke(snapshot.layout.cellSize, frame, snapshot.style).radius > 0;
    return fill || (stroke && wide) ? highlight.bounds : undefined;
  }

  #renderGrid(source: FrameState): HTMLCanvasElement {
    const renderer = this.#state.renderer;
    this.#drawn = undefined;
    const frame = readGridFrame(source, this.#maxPixelRatio);
    if (!frame) {
      renderer.clear();
      this.#reportProjection(source);
      return renderer.canvas;
    }
    this.#projectionError = false;
    const snapshot = this.#state.snapshot;
    if (snapshot) {
      const begin = performance.now();
      const chunks = renderer.draw(
        frame,
        snapshot.style,
        snapshot.filter,
        this.#boundsForHighlight(frame)
      );
      if (chunks) {
        this.#saveDrawn(frame, chunks, begin);
      }
    }
    return renderer.canvas;
  }

  #saveDrawn(frame: GridFrame, chunks: Uint8Array, begin: number): void {
    const end = performance.now();
    if (this.#firstDrawMs === undefined && this.#committedAt !== undefined) {
      this.#firstDrawMs = end - this.#committedAt;
    }
    this.#drawn = {
      frame,
      chunks,
      version: this.#state.renderVersion,
      renderMs: end - begin,
      highlighted: this.#state.renderer.highlighted,
    };
  }

  #reportProjection(frame: FrameState): void {
    if (frame.viewState.projection.getCode() !== 'EPSG:3857' && !this.#projectionError) {
      this.#projectionError = true;
      this.#emit(
        new GridRenderError('GRID_INVALID_RESULT', 'Grid layer can render only on EPSG:3857 maps')
      );
    }
  }

  #emit(error: unknown): void {
    try {
      this.dispatchEvent(new GridLayerErrorEvent(error));
    } catch (listenerError) {
      console.error('A Grid layer error listener threw.', listenerError);
    }
  }

  #notifyChange(): void {
    try {
      this.changed();
    } catch (error) {
      this.getMapInternal()?.render();
      this.#emit(error);
    }
  }

  #invalidate(): void {
    const dataVersion = this.#state.snapshot?.resultVersion;
    if (dataVersion !== this.#dataVersion) {
      this.#dataVersion = dataVersion;
      this.#cache = undefined;
      this.#highlight = undefined;
      this.#committedAt = performance.now();
      this.#firstDrawMs = undefined;
    }
    this.#drawn = undefined;
    this.#notifyChange();
  }

  override unrender(): void {
    this.#drawn = undefined;
    super.unrender();
  }

  protected override disposeInternal(): void {
    this.#drawn = undefined;
    this.#highlight = undefined;
    this.#cache = undefined;
    this.#state.dispose();
    super.disposeInternal();
  }
}
