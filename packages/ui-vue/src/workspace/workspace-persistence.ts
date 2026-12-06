import {
  GISRuntimeError,
  type AppState,
  type GISApp,
  type LayerInstance,
  type ResourceScope,
} from '@gis-kit/gis-core';
import {
  browserWorkspaceOptions,
  captureWorkspaceConfig,
  commitWorkspaceImport,
  isLoadedWorkspaceImport,
  rememberWorkspaceLayers,
  workspacePreferences,
} from '../workspace-config.js';
import type { VueUIOptions } from '../types.js';

const SAVE_DELAY_MS = 250;
const SAVE_STATUSES = ['ready', 'mounted', 'unmounted'];

type LayerSnapshot = ReturnType<AppState['snapshot']>['layers'][number];
type WorkspaceLayer = { snapshot: LayerSnapshot; instance: LayerInstance | undefined };

function workspaceLayers(runtime: GISApp, snapshots: readonly LayerSnapshot[]): WorkspaceLayer[] {
  const transientBranches = new Map<string, boolean>();
  function transient(instance: LayerInstance | undefined): boolean {
    if (!instance) {
      return false;
    }
    const cached = transientBranches.get(instance.id);
    if (cached !== undefined) {
      return cached;
    }
    const excluded =
      instance.transient === true ||
      (instance.parentId !== null && transient(runtime.layers.get(instance.parentId)));
    transientBranches.set(instance.id, excluded);
    return excluded;
  }
  return snapshots
    .map((snapshot) => ({ snapshot, instance: runtime.layers.get(snapshot.id) }))
    .filter(({ instance }) => !transient(instance));
}

function sameWorkspaceLayers(previous: readonly WorkspaceLayer[], next: readonly WorkspaceLayer[]) {
  return (
    previous.length === next.length &&
    previous.every(({ instance, snapshot }, index) => {
      const current = next[index];
      return (
        instance === current.instance &&
        snapshot.id === current.snapshot.id &&
        snapshot.parentId === current.snapshot.parentId &&
        snapshot.status === current.snapshot.status &&
        snapshot.version === current.snapshot.version &&
        (snapshot.type === 'GROUP' || snapshot.zIndex === current.snapshot.zIndex) &&
        snapshot.metadata.opacity === current.snapshot.metadata.opacity
      );
    })
  );
}

function createWorkspaceSaver(
  storageKey: string,
  serialize: () => string,
  report: (cause: unknown) => void
) {
  let baseline: string | undefined;
  let dirtyRevision: number | undefined;
  let flushing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(timer);
  }

  function flush() {
    if (flushing) {
      return;
    }
    cancel();
    const revision = dirtyRevision;
    if (revision === undefined) {
      return;
    }
    flushing = true;
    try {
      const value = serialize();
      if (value !== baseline) {
        localStorage.setItem(storageKey, value);
        baseline = value;
      }
      if (dirtyRevision === revision) {
        dirtyRevision = undefined;
      }
    } catch (cause) {
      report(cause);
    } finally {
      flushing = false;
    }
  }

  return {
    get initialized() {
      return baseline !== undefined;
    },
    initialize() {
      try {
        baseline = serialize();
      } catch (cause) {
        report(cause);
      }
    },
    markDirty(revision: number) {
      dirtyRevision = revision;
    },
    schedule() {
      cancel();
      timer = setTimeout(flush, SAVE_DELAY_MS);
    },
    flush,
    cancel,
  };
}

export function registerWorkspacePersistence(
  runtime: GISApp,
  {
    workspaceStorageKey: key,
    workspaceConfig,
  }: Pick<VueUIOptions, 'workspaceStorageKey' | 'workspaceConfig'>,
  resources: ResourceScope
): void {
  resources.add(runtime.events.once('app:ready', () => rememberWorkspaceLayers(runtime)));
  if (!key) {
    return;
  }
  const options = browserWorkspaceOptions(workspaceConfig);
  let awaitingImportMount = isLoadedWorkspaceImport(key, runtime.config);
  let last = runtime.context.state.snapshot();
  let lastWorkspaceLayers = workspaceLayers(runtime, last.layers);
  let lastPreferences: string | undefined;

  function report(cause: unknown) {
    runtime.events.emit('app:error', {
      error: new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: 'Workspace settings could not be saved.',
        cause,
      }),
    });
  }

  const saver = createWorkspaceSaver(
    key,
    () => JSON.stringify(captureWorkspaceConfig(runtime, options)),
    report
  );

  function detectChange(next: typeof last): boolean {
    const previous = last;
    last = next;
    const preferences =
      saver.initialized && next.extensions['vue-ui'] === previous.extensions['vue-ui']
        ? lastPreferences
        : JSON.stringify(workspacePreferences(next.extensions));
    let layersChanged = false;
    if (next.layers !== previous.layers) {
      const layers = workspaceLayers(runtime, next.layers);
      const allLayersPersistable =
        layers.length === next.layers.length &&
        lastWorkspaceLayers.length === previous.layers.length;
      layersChanged = allLayersPersistable || !sameWorkspaceLayers(lastWorkspaceLayers, layers);
      lastWorkspaceLayers = layers;
    }
    const changed = layersChanged || preferences !== lastPreferences;
    lastPreferences = preferences;
    if (changed && saver.initialized) {
      saver.markDirty(next.revision);
    }
    return changed;
  }

  const unsubscribe = runtime.context.state.subscribe((next) => {
    if (next.revision <= last.revision || !SAVE_STATUSES.includes(next.status)) {
      return;
    }
    const previous = last;
    if (awaitingImportMount) {
      if (next.status !== 'mounted') {
        return;
      }
      awaitingImportMount = false;
      try {
        commitWorkspaceImport(key, runtime.config);
      } catch (cause) {
        report(cause);
      }
    }
    const changed = detectChange(next);
    if (!saver.initialized) {
      saver.initialize();
    } else if (changed) {
      saver.schedule();
    }
    if (next.status === 'unmounted' && previous.status !== 'unmounted') {
      saver.flush();
    }
  });
  resources.add(
    runtime.events.on('app:before-dispose', () => {
      if (awaitingImportMount || !saver.initialized || !SAVE_STATUSES.includes(runtime.status)) {
        return;
      }
      const latest = runtime.context.state.snapshot();
      if (latest.revision > last.revision && SAVE_STATUSES.includes(latest.status)) {
        detectChange(latest);
      }
      saver.flush();
    })
  );
  resources.add(() => {
    unsubscribe();
    saver.cancel();
  });
}
