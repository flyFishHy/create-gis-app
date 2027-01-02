import { layerCapability } from './layer-capabilities.js';
import { applyEngineEffects, type LayerEngineEffect } from './layer-engine-effects.js';
import { planLayerMove } from './layer-order.js';
import { configExportError, preserveExportStacking } from './layer-config-export.js';
import type { ServiceDependencies } from '../context/service-dependencies.js';
import { GISRuntimeError } from '../errors.js';
import type {
  AppContext,
  ExportLayerConfigOptions,
  FeaturePickCandidate,
  FeatureReference,
  LayerAddOptions,
  LayerConfig,
  LayerIdentifyQuery,
  LayerInstance,
  LayerMoveIntent,
  LayerService,
  LayerTreeItem,
  LayerTypeDefinition,
  LayerUpdate,
  MapLocation,
  MapService,
  Unsubscribe,
} from '../types.js';
import type { LayerInstanceImpl } from './layer-instance.js';
import { LayerCreation } from './layer-creation.js';
import { groupChildren, LayerTree } from './layer-tree.js';

export type LayerEvent = {
  type: 'add' | 'remove' | 'update' | 'order' | 'visibility';
  id?: string;
  visible?: boolean;
  revision?: number;
};
type LayerListener = (event: LayerEvent) => void;

function isOpacity(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function legacyOpacity(instance: LayerInstanceImpl): number | undefined {
  const handle = instance.getInternalHandle();
  if (handle?.commitUpdate || handle?.commitUpdateAsync || handle?.update) {
    const value = handle.getMetadata?.().opacity;
    return isOpacity(value) ? value : undefined;
  }
}

export class LayerServiceImpl implements LayerService {
  private readonly tasks = new Set<Promise<LayerInstance>>();
  private readonly definitions = new Map<string, LayerTypeDefinition>();
  private readonly tree = new LayerTree();
  private readonly creation: LayerCreation;
  private readonly listeners = new Set<LayerListener>();
  private mutationEvents?: LayerEvent[];
  private readonly queuedMutationEvents: LayerEvent[] = [];
  private mutationDepth = 0;
  private opacityWriteInProgress = false;

  constructor(
    private readonly map: MapService,
    private readonly dependencies: ServiceDependencies,
    private readonly assertFrameIdle: () => void
  ) {
    this.creation = new LayerCreation(this.tree, {
      map,
      context: () => this.context,
      definition: (type) => this.definitions.get(type),
      assertCanMutate: (action) => this.assertCanMutate(action),
      assertCanDispose: () => {
        this.assertFrameIdle();
        this.assertOpacityIdle();
      },
      layerNotFound: (id) => this.layerNotFound(id),
      emit: (event) => this.emit(event),
      layerChanged: (instance, event) => this.layerChanged(instance, event),
      batchMutation: (operation) => this.batchMutation(operation),
    });
  }
  private get context(): AppContext {
    return this.dependencies.context();
  }
  private changed(): void {
    this.batchMutation(() => {});
  }

  private reconcileSelection(): void {
    const selected = this.context.interactions.getSelection();
    if (
      selected &&
      (!selected.source || selected.source === 'layer') &&
      (!this.tree.get(selected.layerId) || !this.canSelectFeature(selected))
    ) {
      this.context.interactions.clearSelection();
    }
  }

  batchMutation(operation: () => void, stage = 'layer-projection'): void {
    if (this.mutationEvents) {
      operation();
      return;
    }
    const events: LayerEvent[] = [];
    const projectEvents = (revision: number) => {
      for (const event of events) {
        event.revision = revision;
      }
    };
    let queuedAt: number | undefined;
    this.mutationDepth++;
    try {
      this.dependencies.state.batch(
        () => {
          this.mutationEvents = events;
          try {
            operation();
            this.reconcileAfterMutation(stage);
            queuedAt = this.queuedMutationEvents.length;
            this.queuedMutationEvents.push(...events);
          } finally {
            this.mutationEvents = undefined;
          }
        },
        (cause) => {
          if (
            !this.dependencies.state.recoverProjection(stage, cause, projectEvents) &&
            queuedAt !== undefined
          ) {
            this.queuedMutationEvents.splice(queuedAt, events.length);
          }
        },
        projectEvents
      );
    } finally {
      if (--this.mutationDepth === 0) {
        this.flushMutationEvents();
      }
    }
  }

  private flushMutationEvents(): void {
    this.mutationDepth++;
    try {
      for (const event of this.queuedMutationEvents) {
        this.publish(event);
      }
    } finally {
      this.queuedMutationEvents.length = 0;
      this.mutationDepth--;
    }
  }

  private layerChanged(instance: LayerInstanceImpl, event?: LayerEvent): void {
    if (this.tree.get(instance.id) !== instance) {
      return;
    }
    if (event) {
      this.emit(event);
      return;
    }
    this.changed();
  }

  registerType(type: string, definition: LayerTypeDefinition): void {
    if (!type.trim() || this.definitions.has(type)) {
      throw new GISRuntimeError({
        code: 'LAYER_TYPE_DUPLICATE',
        message: `Layer type "${type}" is invalid or already registered.`,
        stage: 'layer-type-registration',
      });
    }
    this.definitions.set(type, definition);
  }

  unregisterType(type: string, definition: LayerTypeDefinition): void {
    if (this.definitions.get(type) === definition) {
      this.definitions.delete(type);
    }
  }

  add(config: LayerConfig, options?: LayerAddOptions): Promise<LayerInstance> {
    return this.trackAddition(this.creation.addTree(config, undefined, options?.transient));
  }

  prepareInitial(configs: readonly LayerConfig[]): readonly LayerConfig[] {
    return configs.map((config, index) => this.creation.prepare(config, `layers[${index}]`));
  }

  validateConfig(configs: readonly LayerConfig[]): void {
    this.prepareInitial(configs);
  }

  addPrepared(config: LayerConfig): Promise<LayerInstance> {
    return this.trackAddition(this.creation.addPreparedTree(config));
  }

  async addChild(groupId: string, config: LayerConfig): Promise<LayerInstance> {
    const group = this.tree.get(groupId);
    if (!group) {
      throw this.layerNotFound(groupId);
    }
    const parent = this.tree.getGroup(groupId);
    if (!parent || !this.tree.isActive(parent)) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: `Layer "${groupId}" is not an active group.`,
        stage: 'layer-create',
      });
    }
    return this.trackAddition(this.creation.addTree(config, parent));
  }

  private async trackAddition(task: Promise<LayerInstance>): Promise<LayerInstance> {
    this.tasks.add(task);
    try {
      return await task;
    } finally {
      this.tasks.delete(task);
    }
  }

  abortPending(): void {
    const reason = new GISRuntimeError({
      code: 'APP_DISPOSED',
      stage: 'layer-operation',
      message: 'Application shutdown was requested.',
    });
    void this.creation.abortPending(reason);
    for (const instance of this.tree.list()) {
      instance.abortUpdate(reason);
    }
  }

  async settle(): Promise<void> {
    while (this.tasks.size) {
      await Promise.allSettled([...this.tasks]);
    }
    await Promise.all(this.tree.list().map((instance) => instance.settleUpdates()));
  }

  async remove(id: string): Promise<void> {
    const instance = this.tree.get(id);
    if (instance) {
      await instance.dispose();
      return;
    }
    const pending = this.creation.cancelPending(id);
    if (!pending) {
      throw this.layerNotFound(id);
    }
    await pending;
  }

  async update(id: string, patch: LayerUpdate): Promise<void> {
    this.assertCanMutate('update a layer');
    const instance = this.tree.get(id);
    if (!instance) {
      throw this.layerNotFound(id);
    }
    await instance.update(patch);
  }

  get(id: string): LayerInstance | undefined {
    return this.tree.get(id);
  }
  has(id: string): boolean {
    return this.tree.get(id) !== undefined;
  }
  list(): LayerInstance[] {
    return this.tree.list();
  }

  /** Only rebuild the playback list on layer changes. A disposing ancestor
   * invalidates a cached entry before asynchronous removal finishes. */
  playbackLayers() {
    return this.tree.list().flatMap((instance) => {
      const port = instance.getInternalHandle()?.playback;
      if (!port || !this.tree.isActiveId(instance.id)) {
        return [];
      }
      return [
        {
          instance,
          port,
          visible: instance.visible,
          version: instance.version,
          active: () =>
            this.tree.get(instance.id) === instance && this.tree.isActiveId(instance.id),
        },
      ];
    });
  }

  getTree() {
    return this.tree.snapshot();
  }

  exportConfig(options: ExportLayerConfigOptions = {}): readonly LayerConfig[] {
    this.assertFrameIdle();
    if (this.mutationEvents) {
      throw configExportError(
        'busy',
        'layers',
        'Scene export must wait for the current layer mutation.'
      );
    }
    const project = (nodes: readonly LayerTreeItem[]): readonly LayerConfig[] =>
      Object.freeze(
        nodes.flatMap((node) => {
          const instance = this.tree.get(node.id);
          if (!instance || instance.status !== 'ready' || instance.transient) {
            return [];
          }
          const children = node.kind === 'group' ? project(node.children) : undefined;
          return children?.length === 0 ? [] : [instance.exportOwnConfig(options, children)];
        })
      );
    return preserveExportStacking(project(this.tree.snapshot()), this.tree.ids());
  }

  getChildren(id: string): readonly LayerInstance[] {
    const group = this.tree.getGroup(id);
    return Object.freeze(group ? groupChildren(group) : []);
  }

  getLeaves(id: string): readonly LayerInstance[] {
    return Object.freeze(this.tree.leaves(id));
  }

  getOpacity(id: string): number | null | undefined {
    if (!this.tree.isActiveId(id)) {
      return undefined;
    }
    const group = this.tree.getGroup(id);
    const values = this.tree.leaves(id).map((leaf) => {
      if (!this.tree.isActiveId(leaf.id)) {
        return undefined;
      }
      const capability = leaf.getInternalHandle()?.capabilities?.opacity;
      if (capability) {
        return capability.getOpacity();
      }
      return group ? undefined : legacyOpacity(leaf);
    });
    const first = values[0];
    if (!isOpacity(first) || !values.every(isOpacity)) {
      return undefined;
    }
    return values.every((value) => value === first) ? first : null;
  }

  async setOpacity(id: string, opacity: number): Promise<void> {
    this.assertCanMutate('set layer opacity');
    if (!isOpacity(opacity)) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: 'Layer opacity must be a finite number between 0 and 1.',
        stage: 'layer-opacity',
        detail: { layerId: id, opacity },
      });
    }
    const source = this.tree.get(id);
    if (!source) {
      throw this.layerNotFound(id);
    }
    const leaves = this.tree.leaves(id);
    if (!leaves.length) {
      throw this.unsupportedOpacity(id);
    }
    if (
      !this.tree.getGroup(id) &&
      this.tree.isActiveId(id) &&
      !source.getInternalHandle()?.capabilities?.opacity &&
      legacyOpacity(source) !== undefined
    ) {
      return source.update({ options: { opacity } });
    }
    this.commitOpacity(leaves, opacity);
  }

  private commitOpacity(leaves: LayerInstanceImpl[], opacity: number): void {
    this.assertOpacityIdle(true);
    const effects = leaves.map((leaf) => this.prepareOpacity(leaf, opacity));
    this.batchMutation(() => {
      this.opacityWriteInProgress = true;
      try {
        applyEngineEffects(effects, 'layer-opacity');
        for (const leaf of leaves) {
          leaf.recordOpacityWrite(opacity);
          this.mutationEvents?.push({ type: 'update', id: leaf.id });
        }
      } finally {
        this.opacityWriteInProgress = false;
      }
    }, 'layer-opacity-projection');
  }

  private reconcileAfterMutation(stage: string): void {
    try {
      this.reconcileSelection();
    } catch (cause) {
      this.reportProjection(
        stage,
        'Could not reconcile selection after the layer mutation.',
        cause
      );
    }
  }

  private reportProjection(
    stage: string,
    message: string,
    cause: unknown,
    cleanupErrors?: unknown[]
  ): void {
    this.context.events.emit('app:error', {
      error: new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message,
        stage,
        cause,
        cleanupErrors,
      }),
    });
  }

  private prepareOpacity(leaf: LayerInstanceImpl, opacity: number): LayerEngineEffect {
    if (!this.tree.isActiveId(leaf.id)) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: `Layer "${leaf.id}" is being disposed.`,
        stage: 'layer-opacity',
        detail: { layerId: leaf.id, reason: 'busy' },
      });
    }
    leaf.assertOpacityReady();
    const capability = leaf.getInternalHandle()?.capabilities?.opacity;
    const previous = capability?.getOpacity();
    if (!capability || !isOpacity(previous)) {
      throw this.unsupportedOpacity(leaf.id);
    }
    return {
      apply: () => capability.setOpacity(opacity),
      rollback: () => capability.setOpacity(previous),
    };
  }

  private unsupportedOpacity(id: string): GISRuntimeError {
    return new GISRuntimeError({
      code: 'CONFIG_INVALID',
      message: `Layer "${id}" does not support this opacity operation.`,
      stage: 'layer-opacity',
      detail: { layerId: id, reason: 'unsupported' },
    });
  }

  canSelectFeature(feature: FeatureReference): boolean {
    if (feature.source && feature.source !== 'layer') {
      return true;
    }
    const layer = this.tree.get(feature.layerId);
    if (!layer) {
      return feature.featureKey === undefined;
    }
    return (
      layer.visible &&
      layer.status === 'ready' &&
      layerCapability(layer.getInternalHandle(), 'feature')?.canSelectFeature?.(feature) !== false
    );
  }

  identify(
    id: string,
    query: LayerIdentifyQuery
  ): Promise<readonly FeaturePickCandidate[]> | undefined {
    const layer = this.tree.get(id);
    if (!layer?.visible || layer.status !== 'ready') {
      return;
    }
    const capability = layerCapability(layer.getInternalHandle(), 'feature');
    const identify = capability?.identify;
    if (!identify) {
      return;
    }
    return Promise.resolve().then(async () => {
      query.signal.throwIfAborted();
      const hits = await identify.call(capability, query);
      return hits.map(({ id: featureId, featureKey, title, properties, geometryType }) => ({
        layerId: id,
        id: featureId,
        featureKey,
        title,
        properties,
        geometryType,
      }));
    });
  }

  getDataLocation(id: string): MapLocation | undefined {
    const instance = this.tree.get(id);
    if (!instance) {
      throw this.layerNotFound(id);
    }
    if (instance.status === 'disposed') {
      return undefined;
    }
    const group = this.tree.getGroup(id);
    const location = group
      ? this.getGroupLocation(groupChildren(group))
      : layerCapability(instance.getInternalHandle(), 'location')?.getDataLocation?.();
    if (!location) {
      return undefined;
    }
    if (location.extent) {
      const [minX, minY, maxX, maxY] = location.extent;
      if (
        location.extent.length !== 4 ||
        !location.extent.every(Number.isFinite) ||
        minX > maxX ||
        minY > maxY
      ) {
        return undefined;
      }
      return minX === maxX && minY === maxY
        ? { coordinate: [minX, minY], projection: location.projection }
        : { extent: [minX, minY, maxX, maxY], projection: location.projection };
    }
    return location.coordinate?.length === 2 && location.coordinate.every(Number.isFinite)
      ? {
          coordinate: [location.coordinate[0], location.coordinate[1]],
          projection: location.projection,
        }
      : undefined;
  }

  setVisibility(id: string, visible: boolean): void {
    const instance = this.tree.get(id);
    if (!instance) {
      throw this.layerNotFound(id);
    }
    instance.setVisibility(visible);
  }

  setOrder(ids: string[]): void {
    this.assertCanMutate('order layers');
    const currentIds = [...this.tree.ids()];
    if (
      ids.length !== currentIds.length ||
      new Set(ids).size !== currentIds.length ||
      ids.some((id) => !this.tree.get(id))
    ) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: 'Layer order must contain each registered layer exactly once.',
        stage: 'layer-order',
        detail: { path: 'layers.order' },
      });
    }
    this.applyOrder(ids);
  }

  move(id: string, intent: LayerMoveIntent): void {
    this.assertCanMutate('move layers');
    const source = this.tree.get(id);
    const target = this.tree.get(intent.targetId);
    if (!source || !target) {
      throw this.layerNotFound(source ? intent.targetId : id);
    }
    if (
      source.parentId !== target.parentId ||
      (intent.position !== 'before' && intent.position !== 'after')
    ) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: 'A layer move requires siblings and a position of before or after.',
        stage: 'layer-order',
        detail: { layerId: id, targetId: intent.targetId, position: intent.position },
      });
    }
    if (source === target) {
      return;
    }
    const { ids, emptyGroupZIndices } = planLayerMove(this.tree.snapshot(), source, intent);
    this.applyOrder(ids, emptyGroupZIndices);
  }

  private applyOrder(
    ids: readonly string[],
    emptyGroupZIndices?: ReadonlyMap<string, number>
  ): void {
    const removing = ids.find((id) => !this.tree.isActiveId(id));
    if (removing !== undefined) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: `Cannot order layers while layer "${removing}" is being disposed.`,
        stage: 'layer-order',
        detail: { layerId: removing, reason: 'busy' },
      });
    }
    const adapter = this.map.getAdapter();
    const leaves = ids
      .map((id) => this.tree.get(id)!)
      .flatMap((instance) => {
        const handle = instance.getInternalHandle();
        instance.assertIdle();
        return handle ? [{ instance, handle, previousZIndex: instance.zIndex }] : [];
      });
    const previousHandles = this.tree.list().flatMap((instance) => {
      const handle = instance.getInternalHandle();
      return handle ? [handle] : [];
    });
    applyEngineEffects(
      [
        {
          apply: () => adapter.setLayerOrder(leaves.map(({ handle }) => handle)),
          rollback: () => adapter.setLayerOrder(previousHandles),
        },
        ...leaves.map(({ handle, previousZIndex }, index) => ({
          apply: () => handle.setZIndex(index),
          rollback: () => handle.setZIndex(previousZIndex),
        })),
      ],
      'layer-order'
    );
    leaves.forEach(({ instance }, index) => instance.recordZIndex(index));
    for (const [id, zIndex] of emptyGroupZIndices ?? []) {
      this.tree.get(id)!.recordZIndex(zIndex);
    }
    this.tree.setOrder(ids);
    this.emit({ type: 'order' });
  }

  async clear(): Promise<void> {
    const pending = this.creation.abortPending(
      new DOMException('Layer creation was cleared.', 'AbortError')
    );
    const errors: unknown[] = [];
    for (const instance of this.tree.list().reverse()) {
      try {
        await instance.dispose();
      } catch (error) {
        errors.push(error);
      }
    }
    await pending;
    if (errors.length) {
      throw new GISRuntimeError({
        code: 'APP_DISPOSE_FAILED',
        message: `${errors.length} layer(s) failed to dispose.`,
        stage: 'layer-clear',
        cleanupErrors: errors,
      });
    }
  }

  subscribe(listener: LayerListener): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private assertCanMutate(action: string): void {
    this.assertFrameIdle();
    this.assertOpacityIdle();
    const status = this.dependencies.state.status;
    if (!['initializing', 'ready', 'mounted', 'unmounted'].includes(status)) {
      throw new GISRuntimeError({
        code:
          status === 'disposed' || status === 'disposing' ? 'APP_DISPOSED' : 'APP_INVALID_STATE',
        message: `Cannot ${action} while the app is ${status}.`,
        stage: 'layer-operation',
      });
    }
  }

  private assertOpacityIdle(includingLayerMutation = false): void {
    if (this.opacityWriteInProgress || (includingLayerMutation && this.mutationEvents)) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: 'A layer transaction is writing to the map adapter.',
        stage: 'layer-opacity',
        detail: { reason: 'busy' },
      });
    }
  }

  private getGroupLocation(children: LayerInstanceImpl[]): MapLocation | undefined {
    const locations = children
      .filter((child) => this.get(child.id) === child)
      .flatMap((child) => {
        const location = this.getDataLocation(child.id);
        return location ? [location] : [];
      });
    if (!locations.length) {
      return undefined;
    }
    const projection =
      locations[0]!.projection ?? this.context.state.snapshot().map.projection ?? undefined;
    if (
      locations.some(
        (location) =>
          (location.projection ?? this.context.state.snapshot().map.projection ?? undefined) !==
          projection
      )
    ) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: 'Group data locations must use the same projection.',
        stage: 'layer-location',
      });
    }
    const bounds = locations.map(
      (location) =>
        location.extent ?? [
          location.coordinate![0],
          location.coordinate![1],
          location.coordinate![0],
          location.coordinate![1],
        ]
    );
    return {
      extent: [
        Math.min(...bounds.map((extent) => extent[0]!)),
        Math.min(...bounds.map((extent) => extent[1]!)),
        Math.max(...bounds.map((extent) => extent[2]!)),
        Math.max(...bounds.map((extent) => extent[3]!)),
      ],
      projection,
    };
  }

  private layerNotFound(id: string): GISRuntimeError {
    return new GISRuntimeError({
      code: 'LAYER_NOT_FOUND',
      message: `Layer "${id}" was not found.`,
      stage: 'layer-operation',
      detail: { layerId: id },
    });
  }

  private emit(event: LayerEvent): void {
    this.batchMutation(() => {
      this.mutationEvents?.push(event);
    });
  }

  private publish(event: LayerEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (cause) {
        this.context.events.emit('app:error', {
          error: new GISRuntimeError({
            code: 'APP_INVALID_STATE',
            message: 'Layer observer failed.',
            stage: 'event-listener',
            cause,
          }),
        });
      }
    }
  }
}
