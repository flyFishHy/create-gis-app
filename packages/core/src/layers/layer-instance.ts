import { layerCapability } from './layer-capabilities.js';
import { applyEngineEffects, type LayerEngineEffect } from './layer-engine-effects.js';
import { projectLayerZIndices } from './layer-order.js';
import { projectDescendantVisibility } from './layer-visibility.js';
import {
  normalizeLayerLegend,
  normalizeLayerLegends,
  normalizeLayerStyle,
  validateActiveLegendId,
  validateDefaultLegendId,
  isDefaultLegend,
} from '../config/layer-config.js';
import { configError, deepFreeze, isPlainObject, validateJsonValue } from '../config/json.js';
import { GISRuntimeError } from '../errors.js';
import type {
  LayerConfig,
  LayerInstance,
  LayerLegendEntry,
  LayerStyle,
  LayerTimeDimension,
  LayerTimeFilter,
  LayerUpdate,
  LegendDefinition,
  MapLayerHandle,
} from '../types.js';

type LayerInstanceChange =
  { type: 'update'; id: string } | { type: 'visibility'; id: string; visible: boolean };

export interface LayerInstanceOptions {
  config: LayerConfig;
  handle?: MapLayerHandle;
  onDispose: () => Promise<void>;
  changed: (event?: LayerInstanceChange) => void;
  transact: (operation: () => void) => void;
  assertMutable: () => void;
  assertCanDispose: () => void;
  parentId: () => string | null;
  children?: () => LayerInstanceImpl[];
  leaves?: () => LayerInstanceImpl[];
}

export class LayerInstanceImpl implements LayerInstance {
  private currentStatus: LayerInstance['status'] = 'ready';
  private currentVisible: boolean;
  private inheritedVisible = true;
  private currentTitle?: string;
  private disposal?: Promise<void>;
  private updates: Promise<void> = Promise.resolve();
  private pendingUpdates = 0;
  private asyncUpdateInProgress = false;
  private updateController?: AbortController;
  private currentLegends: readonly LayerLegendEntry[];
  private currentActiveLegendId: string | null;
  private currentDefaultLegendId: string | null;
  private currentStyle?: LayerStyle;
  private currentVersion = 0;
  private currentZIndex?: number;

  readonly id: string;
  readonly type: string;

  constructor(private readonly options: LayerInstanceOptions) {
    const {
      id,
      type,
      title,
      visible = true,
      legend,
      legends,
      activeLegendId,
      defaultLegendId,
      style,
      zIndex,
    } = options.config;
    this.id = id;
    this.type = type;
    this.currentTitle = title;
    this.currentVisible = visible;
    this.currentZIndex = zIndex;
    this.currentLegends =
      legends ?? normalizeLayerLegends(legend ? [{ ...legend, id: legend.id ?? id }] : [], id);
    const legacyDefault = legend && isDefaultLegend(legend);
    this.currentDefaultLegendId = legacyDefault ? (legend.id ?? id) : (defaultLegendId ?? null);
    this.currentActiveLegendId =
      legend && !legacyDefault ? (legend.id ?? id) : (activeLegendId ?? null);
    this.currentStyle = style === undefined ? undefined : normalizeLayerStyle(style);
  }

  private get handle() {
    return this.options.handle;
  }

  private get children() {
    return this.options.children;
  }

  setZIndex(value: number): void {
    const plan = this.prepareOrder(value);
    applyEngineEffects(plan.effects, 'layer-order');
    plan.commit();
  }

  private prepareOrder(value: number) {
    const order = projectLayerZIndices(this.options.leaves?.() ?? [this], value);
    const entries = order.map(({ leaf, before, after }) => {
      const handle = leaf.handle;
      leaf.assertIdle();
      return {
        apply: () => handle?.setZIndex(after),
        rollback: () => handle?.setZIndex(before),
        commit: () => leaf.recordZIndex(after),
      };
    });
    return {
      effects: entries,
      commit: () => {
        entries.forEach((entry) => entry.commit());
        this.recordZIndex(value);
      },
    };
  }

  recordZIndex(value: number): void {
    this.currentZIndex = value;
  }

  get zIndex(): number {
    const leaves = this.options.leaves?.();
    if (leaves?.length) {
      return Math.max(...leaves.map((leaf) => leaf.zIndex));
    }
    if (this.currentZIndex !== undefined) {
      return this.currentZIndex;
    }
    const initialEngineValue = this.handle?.getMetadata?.().zIndex;
    return typeof initialEngineValue === 'number' && Number.isFinite(initialEngineValue)
      ? initialEngineValue
      : 0;
  }

  get parentId(): string | null {
    return this.options.parentId();
  }

  get childIds(): readonly string[] {
    return Object.freeze(this.children?.().map(({ id }) => id) ?? []);
  }

  get title(): string | undefined {
    return this.currentTitle;
  }
  get style(): LayerStyle | undefined {
    return layerCapability(this.handle, 'styling')?.getStyle?.() ?? this.currentStyle;
  }
  supportsStyleEditing(): boolean {
    return (
      this.status === 'ready' &&
      layerCapability(this.handle, 'styling')?.editable === true &&
      (typeof this.handle?.commitUpdate === 'function' ||
        typeof this.handle?.commitUpdateAsync === 'function' ||
        typeof this.handle?.update === 'function')
    );
  }
  supportsThematicEditing(): boolean {
    return this.getThematicLegendTypes().length > 0;
  }
  getThematicLegendTypes(): readonly ('category' | 'interval')[] {
    if (!this.supportsStyleEditing()) {
      return [];
    }
    const thematic = layerCapability(this.handle, 'styling')?.thematic;
    return thematic === true ? ['category', 'interval'] : (thematic ?? []);
  }
  getFields() {
    return layerCapability(this.handle, 'attributes')?.getFields?.() ?? [];
  }
  getFieldValues(field: string) {
    if (this.currentStatus === 'disposed') {
      return [];
    }
    return Object.freeze([
      ...new Set(
        (layerCapability(this.handle, 'attributes')?.getFieldValues?.(field) ?? []).filter(
          (value) =>
            typeof value === 'string' ||
            typeof value === 'boolean' ||
            (typeof value === 'number' && Number.isFinite(value))
        )
      ),
    ]);
  }
  getFieldObservations(field: string) {
    if (this.currentStatus !== 'ready') {
      return undefined;
    }
    return layerCapability(this.handle, 'attributes')?.getFieldObservations?.(field);
  }

  get version(): number {
    return this.currentVersion;
  }
  get status(): LayerInstance['status'] {
    return this.currentStatus;
  }
  get visible(): boolean {
    return this.currentVisible && this.inheritedVisible;
  }

  get ownVisible(): boolean {
    return this.currentVisible;
  }
  get legend(): LegendDefinition | undefined {
    const config = this.legendConfig;
    if (!config) {
      return undefined;
    }
    const legend = Object.freeze({ ...config, layerId: this.id });
    const capability = layerCapability(this.handle, 'legend');
    return capability?.resolveLegend
      ? normalizeLayerLegend(capability.resolveLegend(legend), this.id)
      : legend;
  }
  get legendConfig() {
    return this.currentLegends.find(
      ({ id }) => id === (this.activeLegendId ?? this.defaultLegendId)
    );
  }
  get legends() {
    return this.currentLegends;
  }
  get activeLegendId() {
    return this.currentActiveLegendId;
  }
  get defaultLegendId() {
    return this.currentDefaultLegendId;
  }
  settleUpdates(): Promise<void> {
    return this.updates;
  }

  setVisibility(visible: boolean): void {
    this.assertActive();
    this.assertIdle();
    this.options.transact(() => {
      this.applyVisibility(visible && this.inheritedVisible);
      this.currentVisible = visible;
      this.currentVersion++;
      this.options.changed({ type: 'visibility', id: this.id, visible: this.visible });
    });
  }

  /** Project the parent gate before publishing a newly attached branch. */
  inheritVisibility(visible: boolean): void {
    const effective = visible && this.currentVisible;
    if (effective !== this.visible || this.children) {
      this.applyVisibility(effective);
    }
    this.inheritedVisible = visible;
  }

  private applyVisibility(visible: boolean): void {
    const plan = this.prepareVisibility(visible);
    applyEngineEffects(plan.effects, 'layer-visibility');
    plan.commit();
  }

  private prepareVisibility(visible: boolean) {
    const effects: LayerEngineEffect[] = [];
    const projection = projectDescendantVisibility<LayerInstanceImpl>(
      this,
      visible,
      (node) => node.children?.() ?? []
    );
    const write = (layer: LayerInstanceImpl, next: boolean, before: boolean) => {
      const handle = layer.handle;
      if (handle) {
        layer.assertIdle();
        effects.push({
          apply: () => handle.setVisible(next),
          rollback: () => handle.setVisible(before),
        });
      }
    };
    write(this, visible, this.visible);
    for (const { node, before, after } of projection) {
      if (after !== before) {
        write(node, after, before);
      }
    }
    return {
      effects,
      commit: () => {
        for (const { node: layer, parentVisible } of projection) {
          layer.inheritedVisible = parentVisible;
        }
        for (const { node: layer, before } of projection) {
          if (before !== layer.visible) {
            layer.currentVersion++;
            layer.options.changed({ type: 'visibility', id: layer.id, visible: layer.visible });
          }
        }
      },
    };
  }

  getTimeDimensions(): readonly LayerTimeDimension[] {
    if (this.currentStatus === 'disposed') {
      return [];
    }
    return layerCapability(this.handle, 'temporal')?.getTimeDimensions?.() ?? [];
  }

  getTimeFilter(): LayerTimeFilter | undefined {
    if (this.currentStatus === 'disposed') {
      return undefined;
    }
    return layerCapability(this.handle, 'temporal')?.getTimeFilter?.();
  }

  supportsLegendFilter(): boolean {
    return (
      this.currentStatus !== 'disposed' &&
      layerCapability(this.handle, 'legend')?.supportsLegendFilter?.() === true
    );
  }

  getLegendFilter(): string | undefined {
    return this.currentStatus === 'disposed'
      ? undefined
      : layerCapability(this.handle, 'legend')?.getLegendFilter?.();
  }

  setLegendFilter(ruleId: string | undefined): void {
    this.assertActive();
    this.assertIdle();
    const capability = layerCapability(this.handle, 'legend');
    const setFilter = capability?.setLegendFilter;
    if (!setFilter || !this.supportsLegendFilter()) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: `Layer "${this.id}" does not support legend filtering.`,
        stage: 'layer-operation',
      });
    }
    this.options.transact(() => {
      setFilter.call(capability, ruleId);
      this.currentVersion++;
      this.options.changed();
    });
  }

  setTimeFilter(filter: LayerTimeFilter | undefined): void {
    this.assertActive();
    this.assertIdle();
    const capability = layerCapability(this.handle, 'temporal');
    const setFilter = capability?.setTimeFilter;
    if (!setFilter) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: `Layer "${this.id}" does not support time filtering.`,
        stage: 'layer-operation',
      });
    }
    if (
      filter &&
      (!filter.field.trim() ||
        !Number.isFinite(filter.start) ||
        !Number.isFinite(filter.end) ||
        filter.start > filter.end)
    ) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: `Layer "${this.id}" received an invalid time filter.`,
        stage: 'layer-operation',
      });
    }
    this.options.transact(() => {
      setFilter.call(capability, filter);
      this.currentVersion++;
      this.options.changed();
    });
  }

  async update(patch: LayerUpdate): Promise<void> {
    this.assertActive();
    validateJsonValue(patch, 'layer.update', new WeakSet(), true);
    const captured = deepFreeze(JSON.parse(JSON.stringify(patch)) as LayerUpdate);
    this.pendingUpdates++;
    const operation = this.updates
      .then(() => this.applyUpdate(captured))
      .finally(() => {
        this.pendingUpdates--;
      });
    this.updates = operation.catch(() => undefined);
    return operation;
  }

  private validateUpdate(patch: LayerUpdate): void {
    if (patch.expectedVersion !== undefined && patch.expectedVersion !== this.currentVersion) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: 'Layer changed since editing began. Reload before applying.',
        stage: 'layer-update',
      });
    }
    if (patch.options?.style !== undefined) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: 'Move options.style to layer.style.',
        stage: 'layer-update',
      });
    }
    if (
      (patch.options !== undefined || patch.style !== undefined) &&
      !this.handle?.commitUpdate &&
      !this.handle?.commitUpdateAsync &&
      !this.handle?.update
    ) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: `Layer "${this.id}" does not support options updates.`,
        stage: 'layer-update',
      });
    }
  }

  private commitCommonUpdate(patch: LayerUpdate): void {
    const order = patch.zIndex === undefined ? undefined : this.prepareOrder(patch.zIndex);
    const visibility =
      patch.visible === undefined
        ? undefined
        : this.prepareVisibility(patch.visible && this.inheritedVisible);
    applyEngineEffects([...(order?.effects ?? []), ...(visibility?.effects ?? [])], 'layer-update');
    order?.commit();
    visibility?.commit();
  }

  private async applyUpdate(patch: LayerUpdate): Promise<void> {
    this.assertActive();
    this.validateUpdate(patch);
    const { legends, activeLegendId, defaultLegendId } = this.planLegends(patch);
    const nextLegend = legends.find(({ id }) => id === (activeLegendId ?? defaultLegendId));
    const legendChanged = !sameLegend(this.legendConfig, nextLegend);
    const nextStyle =
      patch.style === undefined ? this.currentStyle : normalizeLayerStyle(patch.style);
    const {
      expectedVersion: _expectedVersion,
      legend: _legend,
      legends: _legends,
      activeLegendId: _activeLegendId,
      defaultLegendId: _defaultLegendId,
      ...rest
    } = patch;
    const enginePatch = {
      ...rest,
      ...(patch.visible !== undefined ? { visible: patch.visible && this.inheritedVisible } : {}),
      ...(legendChanged
        ? { legend: nextLegend ? Object.freeze({ ...nextLegend, layerId: this.id }) : null }
        : {}),
      ...(patch.style !== undefined ? { style: nextStyle } : {}),
    };
    const handle = this.handle;
    const commitUpdate = handle?.commitUpdate;
    const commitUpdateAsync = handle?.commitUpdateAsync;
    if (Object.keys(enginePatch).length) {
      if (commitUpdate) {
        commitUpdate.call(handle, enginePatch);
      } else if (commitUpdateAsync || handle?.update) {
        this.asyncUpdateInProgress = true;
        try {
          if (commitUpdateAsync) {
            const controller = new AbortController();
            this.updateController = controller;
            await commitUpdateAsync.call(handle, enginePatch, controller.signal);
          } else {
            await handle?.update?.(enginePatch);
          }
        } finally {
          this.updateController = undefined;
          this.asyncUpdateInProgress = false;
        }
      }
    }
    this.assertActive();
    this.options.transact(() => {
      if (!commitUpdate && !commitUpdateAsync) {
        this.commitCommonUpdate(patch);
      }
      if (patch.visible !== undefined) {
        this.currentVisible = patch.visible;
      }
      if (patch.zIndex !== undefined) {
        this.currentZIndex = patch.zIndex;
      }
      if (patch.title !== undefined) {
        this.currentTitle = patch.title;
      }
      this.currentLegends = legends;
      this.currentActiveLegendId = activeLegendId;
      this.currentDefaultLegendId = defaultLegendId;
      this.currentStyle = nextStyle;
      this.currentVersion++;
      this.options.changed(
        patch.visible === undefined
          ? { type: 'update', id: this.id }
          : { type: 'visibility', id: this.id, visible: this.visible }
      );
    });
  }

  private planLegends(patch: LayerUpdate) {
    if (patch.legend === undefined) {
      const legends =
        patch.legends === undefined ? this.legends : normalizeLayerLegends(patch.legends, this.id);
      const activeLegendId =
        patch.activeLegendId !== undefined
          ? validateActiveLegendId(patch.activeLegendId, legends)
          : legends.some(({ id }) => id === this.activeLegendId)
            ? this.activeLegendId
            : null;
      const defaultLegendId = validateDefaultLegendId(
        patch.defaultLegendId !== undefined
          ? patch.defaultLegendId
          : legends.some(({ id }) => id === this.defaultLegendId)
            ? this.defaultLegendId
            : null,
        legends,
        activeLegendId
      );
      return { legends, activeLegendId, defaultLegendId };
    }
    if (
      patch.legends !== undefined ||
      patch.activeLegendId !== undefined ||
      patch.defaultLegendId !== undefined
    ) {
      throw configError('Use either legend or legends with activeLegendId.', 'layer.update.legend');
    }
    const currentId = this.activeLegendId ?? this.defaultLegendId;
    const replacesDefault = currentId !== null && currentId === this.defaultLegendId;
    const backup = this.legends.filter(({ id }) => id !== currentId);
    if (patch.legend === null) {
      return {
        legends: Object.freeze(backup),
        activeLegendId: null,
        defaultLegendId: replacesDefault ? null : this.defaultLegendId,
      };
    }
    let id = patch.legend.id ?? currentId;
    if (currentId !== null && backup.some((entry) => entry.id === id)) {
      // The legacy editor can submit a definition captured before another entry was activated.
      id = currentId;
    }
    if (id == null) {
      const usedIds = new Set(backup.map((entry) => entry.id));
      id = this.id;
      for (let index = 2; usedIds.has(id); index++) {
        id = `${this.id}-${index}`;
      }
    }
    const entry = { ...patch.legend, id };
    const next =
      currentId === null
        ? [...backup, entry]
        : this.legends.map((legend) => (legend.id === currentId ? entry : legend));
    const becomesDefault = (replacesDefault || currentId === null) && isDefaultLegend(entry);
    return {
      legends: normalizeLayerLegends(next, this.id),
      activeLegendId: becomesDefault ? null : id,
      defaultLegendId: becomesDefault ? id : replacesDefault ? null : this.defaultLegendId,
    };
  }

  dispose(): Promise<void> {
    if (this.disposal) {
      return this.disposal;
    }
    try {
      this.options.assertCanDispose();
    } catch (error) {
      return Promise.reject(error);
    }
    this.currentStatus = 'disposed';
    this.updateController?.abort(new DOMException('Layer was disposed.', 'AbortError'));
    // Prevent queued commits immediately, but release the handle only after active work settles.
    this.disposal = this.updates.then(() => this.options.onDispose());
    this.options.changed();
    return this.disposal;
  }

  getMetadata(): Readonly<Record<string, unknown>> {
    return Object.freeze({
      ...this.handle?.getMetadata?.(),
      ...(this.children ? { childIds: this.childIds, zIndex: this.zIndex } : {}),
      id: this.id,
      type: this.type,
      title: this.title,
    });
  }

  getInternalHandle(): MapLayerHandle | undefined {
    return this.handle;
  }

  assertIdle(): void {
    if (this.asyncUpdateInProgress) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: `Layer "${this.id}" is processing an asynchronous adapter update.`,
        stage: 'layer-operation',
        detail: { layerId: this.id, reason: 'busy' },
      });
    }
  }

  assertOpacityReady(): void {
    if (this.pendingUpdates > 0) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: `Layer "${this.id}" has pending updates.`,
        stage: 'layer-opacity',
        detail: { layerId: this.id, reason: 'busy' },
      });
    }
  }

  recordOpacityWrite(): void {
    this.currentVersion++;
  }

  private assertActive(): void {
    this.options.assertMutable();
    if (this.currentStatus === 'disposed') {
      throw new GISRuntimeError({
        code: 'APP_DISPOSED',
        message: `Layer "${this.id}" has been disposed.`,
        stage: 'layer-operation',
      });
    }
  }
}

function sameLegend(before: LayerLegendEntry | undefined, after: LayerLegendEntry | undefined) {
  if (before === after) {
    return true;
  }
  const canonical = (value: LayerLegendEntry | undefined) =>
    JSON.stringify(value, (_key, item: unknown) =>
      isPlainObject(item)
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, item[key]])
          )
        : item
    );
  return canonical(before) === canonical(after);
}
