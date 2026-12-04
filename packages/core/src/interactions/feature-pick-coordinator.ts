import type { InteractionDependencies } from '../context/service-dependencies.js';
import { GISRuntimeError } from '../errors.js';
import { assertRuntimeStatus, writableStatuses } from '../runtime/lifecycle.js';
import type {
  EventService,
  FeaturePickCandidate,
  FeaturePickState,
  MapFeaturePick,
  SelectOptions,
  Unsubscribe,
} from '../types.js';

const identifyTimeout = 2000;

export class FeaturePickCoordinator {
  private featurePicker?: (pick: FeaturePickState | undefined) => void;
  private featurePick?: {
    controller: AbortController;
    stop: Unsubscribe;
    anchoredChoices: boolean;
  };

  constructor(
    private readonly dependencies: InteractionDependencies,
    private readonly events: EventService,
    private readonly select: (options?: SelectOptions) => void
  ) {}

  close(): void {
    this.cancelFeaturePick();
    this.featurePicker = undefined;
  }

  registerFeaturePicker(listener: (pick: FeaturePickState | undefined) => void): Unsubscribe {
    assertRuntimeStatus(
      this.dependencies.state.status,
      'register a feature picker',
      'feature-picking'
    );
    if (this.featurePicker) {
      throw new GISRuntimeError({
        code: 'APP_INVALID_STATE',
        message: 'A feature picker is already registered.',
        stage: 'feature-picking',
      });
    }
    this.featurePicker = listener;
    return () => {
      if (this.featurePicker !== listener) {
        return;
      }
      this.featurePicker = undefined;
      this.cancelFeaturePick();
    };
  }

  cancelFeaturePick(options?: { readonly preserveAnchoredChoices?: boolean }): void {
    const current = this.featurePick;
    if (!current || (options?.preserveAnchoredChoices && current.anchoredChoices)) {
      return;
    }
    this.featurePick = undefined;
    current.stop();
    current.controller.abort();
    this.notifyFeaturePicker(undefined);
  }

  async pickFeatures(pick: MapFeaturePick): Promise<void> {
    const runtime = this.dependencies.state;
    if (!writableStatuses.includes(runtime.status) || runtime.interactions.activeToolId) {
      return;
    }
    this.cancelFeaturePick();
    const controller = new AbortController();
    const { state, layers, map } = this.dependencies.context();
    const start = state.snapshot();
    const current = {
      controller,
      anchoredChoices: false,
      stop: state.subscribe((next) => {
        if (
          next.layers !== start.layers ||
          next.status !== start.status ||
          next.interactions.activeToolId
        ) {
          this.cancelFeaturePick();
          return;
        }
        if (next.map === start.map) {
          return;
        }
        const sameView =
          next.map.ready === start.map.ready &&
          next.map.projection === start.map.projection &&
          next.map.resolution === start.map.resolution &&
          next.map.zoom === start.map.zoom &&
          next.map.rotation === start.map.rotation;
        this.cancelFeaturePick({ preserveAnchoredChoices: sameView });
      }),
    };
    this.featurePick = current;

    const queries = new Map<string, Promise<readonly FeaturePickCandidate[]>>();
    const anchor = pick.location && {
      coordinate: pick.location.coordinate,
      projection: pick.location.projection,
    };
    const position = { pixel: pick.pixel, anchor };
    if (pick.location) {
      const query = { ...pick.location, pixel: pick.pixel, signal: controller.signal };
      for (const id of new Set(pick.layerIds)) {
        const result = layers.identify(id, query);
        if (result) {
          queries.set(id, result);
        }
      }
    }

    let candidates = pick.candidates;
    let incomplete = false;
    if (queries.size) {
      const timeout = setTimeout(() => controller.abort(), identifyTimeout);
      const results = new Map<string, readonly FeaturePickCandidate[]>();
      try {
        const aborted = new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {
            once: true,
          });
        });
        this.notifyFeaturePicker({ status: 'loading', ...position });
        await Promise.all(
          [...queries].map(async ([id, query]) => {
            try {
              results.set(id, await Promise.race([query, aborted]));
            } catch {
              incomplete = true;
            }
          })
        );
      } finally {
        clearTimeout(timeout);
      }
      if (this.featurePick !== current) {
        return;
      }

      const local = new Map<string, FeaturePickCandidate[]>();
      for (const candidate of candidates) {
        if (queries.has(candidate.layerId)) {
          continue;
        }
        const hits = local.get(candidate.layerId);
        if (hits) {
          hits.push(candidate);
        } else {
          local.set(candidate.layerId, [candidate]);
        }
      }
      candidates = [...new Set([...pick.layerIds, ...local.keys()])].flatMap(
        (id) => results.get(id) ?? local.get(id) ?? []
      );
    }

    if (candidates.length > 1 && this.featurePicker) {
      current.anchoredChoices = !!anchor && map.isReady && !!map.getAdapter().addPopupOverlay;
      this.notifyFeaturePicker({ status: 'choices', ...position, candidates, incomplete });
    } else if (candidates[0]) {
      const { title: _title, ...feature } = candidates[0];
      this.select({ feature });
    } else if (!incomplete) {
      this.select();
    } else if (this.featurePicker) {
      this.notifyFeaturePicker({ status: 'failed', ...position });
    } else {
      this.cancelFeaturePick();
    }
  }

  private notifyFeaturePicker(pick: FeaturePickState | undefined): void {
    try {
      this.featurePicker?.(pick);
    } catch (cause) {
      this.events.emit('app:error', {
        error: new GISRuntimeError({
          code: 'APP_INVALID_STATE',
          message: 'Feature picker observer failed.',
          stage: 'feature-picking',
          cause,
        }),
      });
    }
  }
}
