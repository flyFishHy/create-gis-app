import { checkHighlightSupport, normalizeHighlight } from './layer-highlight.js';
import { layerCapability } from './layer-capabilities.js';
import { applyEngineEffects, type LayerEngineEffect } from './layer-engine-effects.js';
import { projectLayerZIndices } from './layer-order.js';
import { projectDescendantVisibility } from './layer-visibility.js';
import { normalizeLayerLegend, normalizeLayerStyle } from '../config/layer-config.js';
import { deepFreeze, validateJsonValue } from '../config/json.js';
import {
  effectiveLegend,
  initialLegendState,
  type LayerLegendState,
} from './layer-legend-state.js';
import { planLayerUpdate } from './layer-update-plan.js';
import {
  configExportError,
  exportInlineSource,
  projectExportResources,
} from './layer-config-export.js';
import { GISRuntimeError } from '../errors.js';
import type {
  LayerConfig,
  LayerAppearance,
  ExportLayerConfigOptions,
  JsonValue,
  LayerInstance,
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
  transient?: boolean;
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
  private engineUpdateInProgress = false;
  private updateController?: AbortController;
  private dataChangeInProgress = false;
  private legendState: LayerLegendState;
  private currentHighlight?: LayerConfig['highlightStyle'];
  private currentStyle?: LayerStyle;
  private currentOptions?: LayerConfig['options'];
  private readonly initialAppearance: LayerAppearance;
  private unprojectedOptions = false;
  private currentVersion = 0;
  private currentZIndex?: number;

  readonly id: string;
  readonly type: string;

  constructor(private readonly options: LayerInstanceOptions) {
    const { id, type, title, visible = true, style, zIndex } = options.config;
    this.id = id;
    this.type = type;
    this.currentTitle = title;
    this.currentVisible = visible;
    this.currentZIndex = zIndex;
    this.legendState = initialLegendState(options.config);
    this.currentStyle = style === undefined ? undefined : normalizeLayerStyle(style);
    if (options.config.highlightStyle !== undefined) {
      this.currentHighlight = normalizeHighlight(options.config.highlightStyle);
      checkHighlightSupport(this.currentHighlight, this.getHighlightProperties());
    }
    this.currentOptions = options.config.options;
    const effectiveStyle = this.style;
    this.initialAppearance = Object.freeze({
      ...this.legendState,
      ...(this.currentHighlight ? { highlightStyle: this.currentHighlight } : {}),
      ...(effectiveStyle ? { style: normalizeLayerStyle(effectiveStyle) } : {}),
    });
  }

  getInitialAppearance(): LayerAppearance {
    return this.initialAppearance;
  }

  get transient(): boolean {
    return this.options.transient === true;
  }

  exportOwnConfig(
    options: ExportLayerConfigOptions,
    children?: readonly LayerConfig[]
  ): LayerConfig {
    this.assertIdle();
    const path = `layers.${this.id}`;
    if (this.unprojectedOptions) {
      throw configExportError(
        'options-unavailable',
        path,
        `Layer "${this.id}" cannot export updated adapter options.`
      );
    }
    const original = this.options.config;
    let source = original.source;
    if (options.dataPolicy === 'inline-live' && source !== undefined) {
      const inline = this.handle?.configExport?.getInlineSource?.();
      if (inline === undefined) {
        throw configExportError(
          'inline-source-unavailable',
          path,
          `Layer "${this.id}" cannot export its live source inline.`
        );
      }
      source = exportInlineSource(inline, `${path}.source`);
    }
    return Object.freeze({
      id: this.id,
      type: this.type,
      visible: this.ownVisible,
      ...(this.title !== undefined ? { title: this.title } : {}),
      ...(children ? { children } : { zIndex: this.zIndex }),
      ...(source === undefined
        ? {}
        : {
            source: projectExportResources(
              source,
              `${path}.source`,
              options,
              typeof source === 'string'
            ),
          }),
      ...(this.currentOptions === undefined
        ? {}
        : {
            options: projectExportResources(
              this.currentOptions,
              `${path}.options`,
              options
            ) as LayerConfig['options'],
          }),
      ...(this.currentStyle === undefined ? {} : { style: this.currentStyle }),
      ...(this.currentHighlight ? { highlightStyle: this.currentHighlight } : {}),
      ...this.exportLegendConfig(original, options, path),
    });
  }

  private exportLegendConfig(
    original: LayerConfig,
    options: ExportLayerConfigOptions,
    path: string
  ) {
    if (this.legends.length || original.legends || original.legend) {
      return {
        legends: projectExportResources(
          this.legends as unknown as JsonValue,
          `${path}.legends`,
          options
        ) as unknown as LayerConfig['legends'],
        activeLegendId: this.activeLegendId,
        defaultLegendId: this.defaultLegendId,
      };
    }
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
  get highlightStyle() {
    return this.currentHighlight;
  }

  getHighlightProperties() {
    const handle = this.handle;
    if (
      this.status !== 'ready' ||
      !(handle?.commitUpdate || handle?.commitUpdateAsync || handle?.update)
    ) {
      return [];
    }
    return layerCapability(handle, 'styling')?.highlight ?? [];
  }

  get style(): LayerStyle | undefined {
    return layerCapability(this.handle, 'styling')?.getStyle?.() ?? this.currentStyle;
  }
  getStyleDescriptor() {
    const descriptor = layerCapability(this.handle, 'styling')?.getStyleDescriptor?.();
    if (descriptor) {
      return Object.freeze({
        symbol: descriptor.symbol,
        editableProperties: Object.freeze([...descriptor.editableProperties]),
      });
    }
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
    return effectiveLegend(this.legendState);
  }
  get legends() {
    return this.legendState.legends;
  }
  get activeLegendId() {
    return this.legendState.activeLegendId;
  }
  get defaultLegendId() {
    return this.legendState.defaultLegendId;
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
    this.assertDataIdle();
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
    const hasAxis = Object.hasOwn(patch, 'timeAxis');
    if (hasAxis || patch.options?.timeAxis !== undefined) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        stage: 'layer-update',
        message: 'Recreate the layer to change timeAxis.',
        detail: {
          path: hasAxis ? 'layer.update.timeAxis' : 'layer.update.options.timeAxis',
        },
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
    const { legend, enginePatch, style } = planLayerUpdate(
      {
        id: this.id,
        legend: this.legendState,
        style: this.currentStyle,
        inheritedVisible: this.inheritedVisible,
      },
      patch
    );
    const handle = this.handle;
    if (enginePatch.highlightStyle !== undefined) {
      checkHighlightSupport(enginePatch.highlightStyle, this.getHighlightProperties());
    }
    const options = this.prepareOptionsUpdate(patch.options);
    const commitUpdate = handle?.commitUpdate;
    const commitUpdateAsync = handle?.commitUpdateAsync;
    if (Object.keys(enginePatch).length) {
      this.engineUpdateInProgress = true;
      try {
        if (commitUpdate) {
          commitUpdate.call(handle, enginePatch);
        } else if (commitUpdateAsync) {
          const controller = new AbortController();
          this.updateController = controller;
          await commitUpdateAsync.call(handle, enginePatch, controller.signal);
        } else if (handle?.update) {
          await handle.update(enginePatch);
        }
      } finally {
        this.updateController = undefined;
        this.engineUpdateInProgress = false;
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
      this.legendState = legend;
      this.currentStyle = style;
      if (enginePatch.highlightStyle !== undefined) {
        this.currentHighlight = enginePatch.highlightStyle ?? undefined;
      }
      this.currentOptions = options.value;
      this.unprojectedOptions = options.unprojected;
      this.currentVersion++;
      this.options.changed(
        patch.visible === undefined
          ? { type: 'update', id: this.id }
          : { type: 'visibility', id: this.id, visible: this.visible }
      );
    });
  }

  private prepareOptionsUpdate(patch: LayerUpdate['options']) {
    const previous = { value: this.currentOptions, unprojected: this.unprojectedOptions };
    if (!patch || !Object.keys(patch).length) {
      return previous;
    }
    const contract = this.handle?.configExport;
    if (!contract?.projectOptions) {
      return { ...previous, unprojected: true };
    }
    const value = contract.projectOptions(this.currentOptions, patch);
    if (value === undefined) {
      return { ...previous, value };
    }
    validateJsonValue(value, 'layer.options', new WeakSet());
    return { ...previous, value: deepFreeze(JSON.parse(JSON.stringify(value)) as typeof value) };
  }

  abortUpdate(reason: unknown): void {
    this.updateController?.abort(reason);
  }

  dispose(): Promise<void> {
    if (this.disposal) {
      return this.disposal;
    }
    try {
      this.options.assertCanDispose();
      this.assertDataIdle();
      for (const leaf of this.options.leaves?.() ?? []) {
        leaf.assertDataIdle();
      }
    } catch (error) {
      return Promise.reject(error);
    }
    this.currentStatus = 'disposed';
    this.abortUpdate(new DOMException('Layer was disposed.', 'AbortError'));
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

  beginDataChange() {
    this.assertActive();
    this.assertIdle();
    this.assertOpacityReady();
    this.dataChangeInProgress = true;
    let committed = false;
    let released = false;
    return {
      commit: () => {
        if (!committed && !released) {
          committed = true;
          this.currentVersion++;
          this.options.changed({ type: 'update', id: this.id });
        }
      },
      dispose: () => {
        if (!released) {
          released = true;
          this.dataChangeInProgress = false;
        }
      },
    };
  }

  private assertDataIdle(): void {
    if (this.dataChangeInProgress) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: `Layer "${this.id}" is processing a data update.`,
        stage: 'data-update',
        detail: { layerId: this.id, reason: 'busy' },
      });
    }
  }

  assertIdle(): void {
    this.assertDataIdle();
    if (this.engineUpdateInProgress) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: `Layer "${this.id}" is processing an adapter update.`,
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

  recordOpacityWrite(opacity: number): void {
    this.currentOptions = Object.freeze({ ...this.currentOptions, opacity });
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
