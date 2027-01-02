import { normalizeLayerInput } from '../config/app-config.js';
import { normalizeLayerLegend } from '../config/layer-config.js';
import { isPlainObject } from '../config/json.js';
import { GISRuntimeError } from '../errors.js';
import { ResourceScopeImpl } from '../runtime/resource-scope.js';
import type {
  AppContext,
  LayerConfig,
  LayerCreationContext,
  LayerInstance,
  LayerTypeDefinition,
  MapAdapter,
  MapLayerHandle,
  MapService,
} from '../types.js';
import { LayerInstanceImpl } from './layer-instance.js';
import type { LayerEvent } from './layer-service.js';
import { groupChildren, layerLeaves, type LayerTree, type LayerNode } from './layer-tree.js';

interface LayerCreationPort {
  map: MapService;
  context(): AppContext;
  definition(type: string): LayerTypeDefinition | undefined;
  assertCanMutate(action: string): void;
  assertCanDispose(): void;
  layerNotFound(id: string): GISRuntimeError;
  emit(event: LayerEvent): void;
  layerChanged(instance: LayerInstanceImpl, event?: LayerEvent): void;
  batchMutation(operation: () => void): void;
}

class LayerAddition {
  readonly reserved = new Set<string>();
  readonly staged: LayerNode[] = [];
  readonly attachments: (() => void)[] = [];
  readonly cleanupErrors: unknown[] = [];
  readonly controller = new AbortController();
  finish: () => void = () => {};
  readonly settled = new Promise<void>((resolve) => {
    this.finish = resolve;
  });
  published = false;

  constructor(
    readonly parent: LayerNode | undefined,
    readonly transient = false
  ) {}
}

function belongsTo(addition: LayerAddition, group: LayerNode): boolean {
  for (let node = addition.parent; node; node = node.parent) {
    if (node === group) {
      return true;
    }
  }
  return false;
}

function describeCreationFailure(config: LayerConfig, cause: unknown, cleanupErrors: unknown[]) {
  if (!cleanupErrors.length) {
    return cause;
  }
  const error = cause instanceof GISRuntimeError ? cause : undefined;
  return new GISRuntimeError({
    code: error?.code ?? 'LAYER_CREATE_FAILED',
    message: error?.message ?? `Layer "${config.id}" creation failed.`,
    stage: error?.stage ?? 'layer-create',
    detail: error?.detail,
    cause,
    cleanupErrors: [...(error?.cleanupErrors ?? []), ...cleanupErrors],
  });
}

async function releaseLayer(
  adapter: MapAdapter,
  handle: MapLayerHandle,
  attachAttempted: boolean
): Promise<unknown[]> {
  const errors: unknown[] = [];
  if (attachAttempted) {
    try {
      adapter.removeLayer(handle);
    } catch (error) {
      errors.push(error);
    }
  }
  try {
    await handle.dispose();
  } catch (error) {
    errors.push(error);
  }
  return errors;
}

function checkPlaybackReferences(config: LayerConfig, context: AppContext): void {
  if (!config.timeAxis) {
    return;
  }
  const refs = [['timeAxis.source', config.timeAxis.source.key]];
  if (
    isPlainObject(config.source) &&
    config.source.type === 'ref' &&
    typeof config.source.key === 'string'
  ) {
    refs.push(['source', config.source.key]);
  }
  for (const [field, key] of refs) {
    const dataSet = context.data.get(key);
    if (dataSet?.status !== 'ready') {
      throw new GISRuntimeError({
        code: dataSet ? 'APP_INVALID_STATE' : 'DATASET_NOT_FOUND',
        stage: 'time-bind',
        message: 'Playback requires a ready data source.',
        detail: { layerId: config.id, dataSetId: key, path: `layers.${config.id}.${field}.key` },
      });
    }
  }
}

function adapterLayerConfig(config: LayerConfig): LayerConfig {
  const { legend, legends, activeLegendId, defaultLegendId, ...rest } = config;
  const active = legend ?? legends?.find(({ id }) => id === (activeLegendId ?? defaultLegendId));
  return { ...rest, ...(active ? { legend: active } : {}) };
}

export class LayerCreation {
  private readonly pending = new Map<string, LayerAddition>();

  constructor(
    private readonly tree: LayerTree,
    private readonly port: LayerCreationPort
  ) {}

  cancelPending(id: string): Promise<void> | undefined {
    const addition = this.pending.get(id);
    if (!addition || addition.published) {
      return undefined;
    }
    addition.controller.abort(
      new DOMException(`Layer "${id}" creation was cancelled.`, 'AbortError')
    );
    return addition.settled;
  }

  async abortPending(reason: unknown): Promise<void> {
    const pending = [...new Set(this.pending.values())].filter((addition) => !addition.published);
    for (const addition of pending) {
      addition.controller.abort(reason);
    }
    await Promise.all(pending.map((addition) => addition.settled));
  }

  private abortChildren(group: LayerNode): void {
    for (const addition of new Set(this.pending.values())) {
      if (!addition.published && belongsTo(addition, group)) {
        addition.controller.abort(this.port.layerNotFound(group.instance.id));
      }
    }
  }

  async addTree(
    input: LayerConfig,
    parent?: Extract<LayerNode, { kind: 'group' }>,
    transient?: boolean
  ): Promise<LayerInstance> {
    this.port.assertCanMutate('add a layer');
    const config = normalizeLayerInput(input);
    return this.addPreparedTree(
      this.prepareConfig(config, `layers.${config.id}`),
      parent,
      transient
    );
  }

  prepare(input: LayerConfig, path: string): LayerConfig {
    return this.prepareConfig(normalizeLayerInput(input), path);
  }

  private prepareConfig(config: LayerConfig, path: string): LayerConfig {
    if (config.type === 'GROUP') {
      const children = config.children?.map((child, index) =>
        this.prepareConfig(child, `${path}.children[${index}]`)
      );
      return Object.freeze({ ...config, children: children && Object.freeze(children) });
    }
    const definition = this.requireDefinition(config, path);
    if (!definition.normalize) {
      return config;
    }
    try {
      const input = config.legends ? Object.freeze(adapterLayerConfig(config)) : config;
      const normalized = normalizeLayerInput(definition.normalize(input));
      if (
        normalized.id !== config.id ||
        normalized.type !== config.type ||
        normalized.children !== undefined
      ) {
        throw new Error('Layer normalization must preserve the layer identity and topology.');
      }
      if (!config.legends) {
        return normalized;
      }
      const { legend: _legend, ...adapterFields } = normalized;
      return Object.freeze({
        ...adapterFields,
        legends: config.legends,
        activeLegendId: config.activeLegendId ?? null,
        defaultLegendId: config.defaultLegendId ?? null,
      });
    } catch (cause) {
      const detail = cause instanceof GISRuntimeError ? cause.detail : undefined;
      const field =
        detail && typeof detail === 'object' && 'path' in detail && typeof detail.path === 'string'
          ? detail.path.replace(/^layer\./, '')
          : undefined;
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message:
          cause instanceof Error
            ? cause.message
            : `Invalid configuration for layer "${config.id}".`,
        stage: 'config-validation',
        detail: { layerId: config.id, path: field ? `${path}.${field}` : path },
        cause,
      });
    }
  }

  async addPreparedTree(
    config: LayerConfig,
    parent?: Extract<LayerNode, { kind: 'group' }>,
    transient?: boolean
  ): Promise<LayerInstance> {
    this.port.assertCanMutate('add a layer');
    const addition = new LayerAddition(parent, transient);
    const { signal } = addition.controller;
    try {
      this.reserve(config, addition);
      const root = await this.createLayer(config, addition);
      signal.throwIfAborted();
      this.port.assertCanMutate('publish a layer');
      const initialParentVisibility = parent && this.parentVisibility(parent);
      if (initialParentVisibility !== undefined) {
        root.instance.inheritVisibility(initialParentVisibility);
      }
      for (const attach of addition.attachments) {
        signal.throwIfAborted();
        attach();
      }
      signal.throwIfAborted();
      this.port.assertCanMutate('publish a layer');
      if (parent) {
        this.reconcileParentVisibility(root, parent, initialParentVisibility);
      }
      signal.throwIfAborted();
      // Publish the complete tree before any observer can read its children.
      this.port.batchMutation(() => {
        this.tree.publish(addition.staged, root, parent);
        addition.published = true;
        for (const { instance } of addition.staged) {
          this.port.emit({ type: 'add', id: instance.id });
        }
      });
      return root.instance;
    } catch (cause) {
      if (!addition.published) {
        await this.releaseStaged(addition);
      }
      throw describeCreationFailure(config, cause, addition.cleanupErrors);
    } finally {
      addition.staged.length = 0;
      for (const id of addition.reserved) {
        this.pending.delete(id);
      }
      addition.finish();
    }
  }

  private parentVisibility(parent: Extract<LayerNode, { kind: 'group' }>): boolean {
    if (!this.tree.isActive(parent)) {
      throw this.port.layerNotFound(parent.instance.id);
    }
    return parent.instance.visible;
  }

  private reconcileParentVisibility(
    root: LayerNode,
    parent: Extract<LayerNode, { kind: 'group' }>,
    applied: boolean | undefined
  ): void {
    const current = this.parentVisibility(parent);
    if (current === applied) {
      return;
    }
    root.instance.inheritVisibility(current);
    this.port.assertCanMutate('publish a layer');
    if (this.parentVisibility(parent) !== current) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: 'Parent visibility changed while publishing the layer.',
        stage: 'layer-create',
        detail: { layerId: root.instance.id, parentId: parent.instance.id },
      });
    }
  }

  private requireDefinition(config: LayerConfig, path: string): LayerTypeDefinition {
    const definition = this.port.definition(config.type);
    if (!definition) {
      throw new GISRuntimeError({
        code: 'LAYER_TYPE_NOT_FOUND',
        message: `Layer type "${config.type}" is not registered.`,
        stage: 'layer-create',
        detail: { layerId: config.id, path: `${path}.type` },
      });
    }
    return definition;
  }

  private async releaseStaged(addition: LayerAddition): Promise<void> {
    for (const { instance: layer } of [...addition.staged].reverse()) {
      if (layer.status === 'disposed') {
        continue;
      }
      try {
        await layer.dispose();
      } catch (cleanupError) {
        this.collectCleanupError(addition, cleanupError);
      }
    }
  }

  private collectCleanupError(addition: LayerAddition, error: unknown): void {
    if (
      error instanceof GISRuntimeError &&
      error.code === 'APP_DISPOSE_FAILED' &&
      error.cleanupErrors?.length
    ) {
      for (const cause of error.cleanupErrors) {
        this.collectCleanupError(addition, cause);
      }
    } else {
      addition.cleanupErrors.push(error);
    }
  }

  private reserve(config: LayerConfig, addition: LayerAddition): void {
    if (this.tree.get(config.id) || this.pending.has(config.id)) {
      throw new GISRuntimeError({
        code: 'LAYER_DUPLICATE',
        message: `Layer "${config.id}" already exists.`,
        stage: 'layer-create',
        detail: { layerId: config.id },
      });
    }
    this.pending.set(config.id, addition);
    addition.reserved.add(config.id);
    for (const child of config.children ?? []) {
      this.reserve(child, addition);
    }
  }

  private async createLayer(inputConfig: LayerConfig, addition: LayerAddition): Promise<LayerNode> {
    const config = inputConfig;
    addition.controller.signal.throwIfAborted();
    if (config.type === 'GROUP') {
      return this.addGroup(config, addition);
    }
    const definition = this.requireDefinition(config, `layers.${config.id}`);
    checkPlaybackReferences(config, this.port.context());
    const adapter = this.port.map.getAdapter();
    const adapterConfig = adapterLayerConfig(config);
    const active = adapterConfig.legend;
    const resources = new ResourceScopeImpl();
    const creation = { resources, signal: addition.controller.signal };
    const factoryConfig = Object.freeze({
      ...adapterConfig,
      ...(active ? { legend: normalizeLayerLegend(active, config.id) } : {}),
    });
    const handle = await this.runFactory(definition, factoryConfig, addition, creation);
    let attachAttempted = false;
    try {
      creation.signal.throwIfAborted();
      this.port.assertCanMutate('finish adding a layer');
      if (config.timeAxis && !handle.playback) {
        throw new GISRuntimeError({
          code: 'CONFIG_INVALID',
          stage: 'time-bind',
          message: 'A layer with timeAxis must provide a playback port.',
          detail: { layerId: config.id, reason: 'missing-playback-port' },
        });
      }
      if (config.visible === false) {
        handle.setVisible(false);
      }
      if (config.zIndex !== undefined) {
        handle.setZIndex(config.zIndex);
      }
      const instance: LayerInstanceImpl = new LayerInstanceImpl({
        config,
        transient: addition.transient,
        handle,
        onDispose: async () => {
          let errors: unknown[];
          try {
            errors = await this.releaseOwnedLayer(adapter, handle, resources, attachAttempted);
          } finally {
            this.removePublished(node);
          }
          if (errors.length) {
            throw new GISRuntimeError({
              code: 'APP_DISPOSE_FAILED',
              message: `Layer "${config.id}" cleanup failed.`,
              cleanupErrors: errors,
            });
          }
        },
        changed: (event) => this.port.layerChanged(instance, event),
        parentId: () => node.parent?.instance.id ?? null,
        transact: (operation) => this.port.batchMutation(operation),
        assertMutable: () => this.assertMutable(node),
        assertCanDispose: () => this.port.assertCanDispose(),
      });
      const node: LayerNode = { kind: 'leaf', instance, parent: undefined };
      addition.staged.push(node);
      addition.attachments.push(() => {
        attachAttempted = true;
        adapter.addLayer(handle);
      });
      return node;
    } catch (cause) {
      addition.cleanupErrors.push(
        ...(await this.releaseOwnedLayer(adapter, handle, resources, attachAttempted))
      );
      throw cause;
    }
  }

  private async runFactory(
    definition: LayerTypeDefinition,
    config: LayerConfig,
    addition: LayerAddition,
    creation: LayerCreationContext
  ): Promise<MapLayerHandle> {
    const { signal, resources } = creation;
    const close = () => {
      // Collect the result when the factory actually unwinds, even if it ignored cancellation.
      void resources.dispose().catch(() => {});
    };
    signal.addEventListener('abort', close, { once: true });
    try {
      signal.throwIfAborted();
      return await definition.create(this.port.context(), config, creation);
    } catch (cause) {
      try {
        await resources.dispose();
      } catch (error) {
        this.collectCleanupError(addition, error);
      }
      throw cause;
    } finally {
      signal.removeEventListener('abort', close);
    }
  }

  private async releaseOwnedLayer(
    adapter: MapAdapter,
    handle: MapLayerHandle,
    resources: ResourceScopeImpl,
    attachAttempted: boolean
  ): Promise<unknown[]> {
    const errors = await releaseLayer(adapter, handle, attachAttempted);
    try {
      await resources.dispose();
    } catch (error) {
      if (error instanceof GISRuntimeError && error.cleanupErrors) {
        errors.push(...error.cleanupErrors);
      } else {
        errors.push(error);
      }
    }
    return errors;
  }

  private async addGroup(config: LayerConfig, addition: LayerAddition): Promise<LayerNode> {
    if (!config.children?.length) {
      throw new GISRuntimeError({
        code: 'CONFIG_INVALID',
        message: `Group layer "${config.id}" must contain at least one child.`,
        stage: 'layer-create',
        detail: { path: `layers.${config.id}.children` },
      });
    }
    const children: LayerNode[] = [];
    for (const child of config.children) {
      children.push(await this.createLayer(child, addition));
    }
    this.port.assertCanMutate('finish adding a group layer');

    const group: LayerInstanceImpl = new LayerInstanceImpl({
      config,
      transient: addition.transient,
      onDispose: async () => {
        this.abortChildren(node);
        const errors: unknown[] = [];
        try {
          for (const { instance } of [...children].reverse()) {
            try {
              await instance.dispose();
            } catch (error) {
              errors.push(error);
            }
          }
        } finally {
          this.removePublished(node);
        }
        if (errors.length) {
          throw new GISRuntimeError({
            code: 'APP_DISPOSE_FAILED',
            message: `Group "${config.id}" child cleanup failed.`,
            stage: 'group-dispose',
            cleanupErrors: errors,
          });
        }
      },
      changed: (event) => this.port.layerChanged(group, event),
      parentId: () => node.parent?.instance.id ?? null,
      transact: (operation) => this.port.batchMutation(operation),
      assertMutable: () => this.assertMutable(node),
      assertCanDispose: () => this.port.assertCanDispose(),
      children: () => groupChildren(node),
      leaves: () => layerLeaves(node),
    });
    const node = this.tree.stageGroup(group, children);
    addition.staged.push(node);
    if (!group.visible) {
      group.inheritVisibility(true);
    }
    if (config.zIndex !== undefined) {
      group.setZIndex(config.zIndex);
    }
    return node;
  }

  private removePublished(node: LayerNode): void {
    this.port.batchMutation(() => {
      if (this.tree.remove(node)) {
        this.port.emit({ type: 'remove', id: node.instance.id });
      }
    });
  }

  private assertMutable(node: LayerNode): void {
    this.port.assertCanMutate('update a layer');
    if (!this.tree.isActive(node)) {
      throw new GISRuntimeError({
        code: 'APP_DISPOSED',
        message: `Layer "${node.instance.id}" or its parent is being disposed.`,
        stage: 'layer-operation',
      });
    }
  }
}
