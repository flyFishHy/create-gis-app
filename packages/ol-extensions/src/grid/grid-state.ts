import { findGridCell, SpatialAnalysisError } from '@gis-kit/spatial-analysis';
import type { GridAggregateOptions, GridCellIndex, GridResult } from '@gis-kit/spatial-analysis';
import { createGridWorkerClient } from '@gis-kit/spatial-analysis/worker';
import type {
  GridWorkerInput,
  GridWorkerRunOptions,
  GridWorkerTimings,
} from '@gis-kit/spatial-analysis/worker';
import { cellPaint } from './grid-picking.js';
import type { PickGridState } from './grid-picking.js';
import { GridRenderer } from './grid-renderer.js';
import type { GridStage } from './grid-renderer.js';
import { normalizeGridStyle } from './grid-style.js';
import type { NormalGridStyle } from './grid-style.js';
import { layoutGrid, rowBounds } from './layout.js';
import { compileGridPalette, packPalette } from './palette.js';
import type { CompiledGridPalette } from './palette.js';
import { validateGridResult } from './grid-result.js';
import { GridUpdateQueue } from './grid-update.js';
import { GridRenderError } from './types.js';
import type { GridLoadTimings, GridStyle } from './types.js';

export interface GridSnapshot extends PickGridState {
  readonly compiled: CompiledGridPalette;
  readonly filterId: string | undefined;
}

function paletteChanged(before: NormalGridStyle, after: NormalGridStyle): boolean {
  return (
    before.fill.some((value, index) => after.fill[index] !== value) ||
    JSON.stringify(before.legend) !== JSON.stringify(after.legend)
  );
}

export class GridState {
  readonly renderer: GridRenderer;
  readonly #worker = createGridWorkerClient();
  readonly #queue = new GridUpdateQueue();
  #style: NormalGridStyle;
  #compiled: CompiledGridPalette;
  #snapshot?: GridSnapshot;
  #restore?: AbortController;
  #resultVersion = 0;
  #renderVersion = 0;
  #timings?: GridLoadTimings;

  constructor(
    readonly ownerId: string,
    style: GridStyle | undefined,
    readonly changed: () => void,
    readonly onError: (error: unknown) => void
  ) {
    this.#style = normalizeGridStyle(style);
    this.#compiled = compileGridPalette(this.#style);
    this.renderer = new GridRenderer((event, error) => {
      if (event === 'lost') {
        this.#lose();
      } else if (event === 'restored') {
        void this.#recover();
      } else {
        this.onError(error);
      }
    });
  }

  get snapshot(): GridSnapshot | undefined {
    return this.#snapshot;
  }

  get style(): NormalGridStyle {
    return this.#style;
  }

  get renderVersion(): number {
    return this.#renderVersion;
  }

  get timings(): GridLoadTimings | undefined {
    return this.#timings;
  }

  async setData(
    input: GridWorkerInput,
    options: GridAggregateOptions,
    run: GridWorkerRunOptions = {}
  ): Promise<void> {
    if (options?.grid?.crs !== 'EPSG:3857') {
      throw new SpatialAnalysisError('UNSUPPORTED_CRS', 'GridWebGLLayer requires EPSG:3857');
    }
    await this.#queue.run('data', run.signal, async (signal) => {
      const { result, timings } = await this.#worker.aggregate(input, options, { ...run, signal });
      await this.#setResult(result, signal, timings);
    });
  }

  async setResult(result: GridResult, signal?: AbortSignal): Promise<void> {
    await this.#queue.run('data', signal, (active) => this.#setResult(result, active));
  }

  async #setResult(
    result: GridResult,
    signal: AbortSignal,
    worker?: GridWorkerTimings
  ): Promise<void> {
    const start = performance.now();
    await validateGridResult(result, signal);
    const checked = performance.now();
    const layout = await layoutGrid(result, signal);
    const laidOut = performance.now();
    const palette = await packPalette(result, layout, this.#compiled, signal);
    const colored = performance.now();
    const filterId = this.#validFilter(this.#compiled);
    const next = {
      result,
      layout,
      palette,
      style: this.#style,
      compiled: this.#compiled,
      filterId,
      filter: filterId ? (this.#compiled.ruleIds.get(filterId) ?? 0) : 0,
      ownerId: this.ownerId,
      resultVersion: this.#resultVersion + 1,
    };
    const stage = await this.renderer.stage(layout, palette, signal);
    this.#commitStage(stage, signal);
    this.#timings = {
      worker,
      validationMs: checked - start,
      layoutMs: laidOut - checked,
      paletteMs: colored - laidOut,
      uploadMs: performance.now() - colored,
    };
    this.#resultVersion = next.resultVersion;
    this.#publish(next);
  }

  async setStyle(patch: GridStyle, signal?: AbortSignal): Promise<void> {
    const style = normalizeGridStyle(patch, this.#style);
    const changed = paletteChanged(this.#style, style);
    const compiled = changed ? compileGridPalette(style) : this.#compiled;
    await this.#queue.run('style', signal, (active) => this.#applyStyle(style, compiled, active));
  }

  async #applyStyle(
    style: NormalGridStyle,
    compiled: CompiledGridPalette,
    signal: AbortSignal
  ): Promise<void> {
    const current = this.#snapshot;
    if (!current) {
      this.#publish(undefined, style, compiled);
      return;
    }
    const filterId = this.#validFilter(compiled);
    let palette = current.palette;
    if (compiled !== current.compiled) {
      palette = await packPalette(current.result, current.layout, compiled, signal);
      const stage = await this.renderer.stage(current.layout, palette, signal);
      this.#commitStage(stage, signal);
    } else {
      signal.throwIfAborted();
    }
    const filter = filterId ? (compiled.ruleIds.get(filterId) ?? 0) : 0;
    this.#publish({ ...current, style, compiled, palette, filter, filterId }, style, compiled);
  }

  #validFilter(compiled: CompiledGridPalette): string | undefined {
    const id = this.#snapshot?.filterId;
    return id && compiled.ruleIds.has(id) ? id : undefined;
  }

  setFilter(id: string | undefined): void {
    this.#queue.assertIdle();
    const current = this.#snapshot;
    const filter = id === undefined ? 0 : this.#compiled.ruleIds.get(id);
    if (filter === undefined) {
      throw new GridRenderError('GRID_INVALID_STYLE', 'Unknown grid legend filter');
    }
    if (!current || current.filterId === id) {
      return;
    }
    this.#publish({ ...current, filter, filterId: id });
  }

  #commitStage(stage: GridStage, signal: AbortSignal): void {
    try {
      signal.throwIfAborted();
      this.#queue.assertActive();
      this.renderer.commit(stage);
    } finally {
      this.renderer.release(stage);
    }
  }

  #publish(
    snapshot: GridSnapshot | undefined,
    style = this.#style,
    compiled = this.#compiled
  ): void {
    this.#snapshot = snapshot;
    this.#style = style;
    this.#compiled = compiled;
    this.#renderVersion++;
    this.changed();
  }

  visibleRow(index: GridCellIndex): number | undefined {
    const current = this.#snapshot;
    if (!current) {
      return undefined;
    }
    const row = findGridCell(current.result, index);
    if (row === undefined) {
      return undefined;
    }
    const { fill, stroke } = cellPaint(current, row);
    return fill || stroke ? row : undefined;
  }

  highlightBounds(index: GridCellIndex) {
    const snap = this.#snapshot;
    const row = this.visibleRow(index);
    return snap && row !== undefined ? rowBounds(snap.result, row) : undefined;
  }

  cancel(): void {
    this.#queue.cancel();
  }

  #lose(): void {
    this.#restore?.abort();
    this.#queue.cancel(new GridRenderError('GRID_CONTEXT_LOST', 'Grid WebGL context was lost'));
    this.changed();
  }

  async #recover(): Promise<void> {
    const snapshot = this.#snapshot;
    if (!snapshot || this.#queue.disposed) {
      this.changed();
      return;
    }
    this.#restore?.abort();
    const controller = new AbortController();
    this.#restore = controller;
    let stage: GridStage | undefined;
    try {
      stage = await this.renderer.stage(snapshot.layout, snapshot.palette, controller.signal);
      if (this.#currentRestore(snapshot, controller)) {
        this.#commitStage(stage, controller.signal);
        this.changed();
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        this.onError(error);
      }
    } finally {
      if (stage) {
        this.renderer.release(stage);
      }
      if (this.#restore === controller) {
        this.#restore = undefined;
      }
    }
  }

  #currentRestore(snapshot: GridSnapshot, controller: AbortController): boolean {
    const current = this.#snapshot;
    return (
      this.#restore === controller &&
      !controller.signal.aborted &&
      current?.layout === snapshot.layout &&
      current.palette === snapshot.palette
    );
  }

  dispose(): void {
    this.#restore?.abort();
    this.#queue.dispose();
    this.#worker.dispose();
    this.renderer.dispose();
    this.#snapshot = undefined;
  }
}
