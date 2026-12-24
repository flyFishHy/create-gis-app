import { GISRuntimeError, type LayerInstance, type LayerStyle } from '@gis-kit/gis-core';
import { asArray } from 'ol/color.js';
import type { WritableVectorTarget } from '../layers/common/layer-binding.js';
import type { ToolId } from './tool-targets.js';

export function defaultToolStyle(tool: ToolId, color: string): LayerStyle {
  const stroke = { strokeColor: color, strokeWidth: 2 };
  if (tool === 'draw-point') {
    return { ...stroke, fillColor: color, pointRadius: 4 };
  }
  if (tool === 'draw-polygon' || tool === 'measure-area') {
    const rgb = asArray(color).slice(0, 3);
    return { ...stroke, fillColor: 'rgb(' + rgb.join(',') + ')', fillOpacity: 0.16 };
  }
  return { ...stroke, lineDash: 'solid' };
}

interface Owner {
  layer: LayerInstance;
  tool: ToolId;
}
interface Follow extends Owner {
  target: WritableVectorTarget;
  epoch: number;
  timer?: ReturnType<typeof setTimeout>;
  pending?: Promise<void>;
}

export function followToolColor(
  owner: (target: WritableVectorTarget) => Owner | undefined,
  report: (message: string, cause: unknown) => void
) {
  let color = '#3b82f6';
  const states = new Map<WritableVectorTarget, Follow>();
  function stop(target: WritableVectorTarget) {
    clearTimeout(states.get(target)?.timer);
    states.delete(target);
  }
  function current(state: Follow) {
    const { target, layer, epoch } = state;
    if (states.get(target) !== state) {
      return false;
    }
    if (owner(target)?.layer === layer && target.getStyleWriteEpoch() === epoch) {
      return true;
    }
    stop(target);
    return false;
  }
  const readColor = () => color;
  const apply = themeWriter(current, readColor, report);
  function schedule(state: Follow) {
    if (state.pending || state.timer !== undefined || !current(state)) {
      return;
    }
    enqueueTheme(state, readColor, apply, schedule);
  }
  return {
    color: readColor,
    set(value: string) {
      color = value;
      states.forEach(schedule);
    },
    attach(target: WritableVectorTarget) {
      const initial = owner(target);
      if (!initial || target.getStyleWriteEpoch() !== 0) {
        return;
      }
      const state = { ...initial, target, epoch: 0 };
      states.set(target, state);
      schedule(state);
    },
    stop,
    pending: (target: WritableVectorTarget) => states.get(target)?.pending,
  };
}
// Let the creating import or draw finish its synchronous data transaction first.
function enqueueTheme(
  state: Follow,
  readColor: () => string,
  apply: (state: Follow, retry: boolean) => Promise<void>,
  refresh: (state: Follow) => void
) {
  if (state.layer.style?.strokeColor === readColor()) {
    return;
  }
  state.timer = setTimeout(() => {
    state.timer = undefined;
    const requested = readColor();
    state.pending = apply(state, true).finally(() => {
      state.pending = undefined;
      if (requested !== readColor()) {
        refresh(state);
      }
    });
  }, 0);
}
function themeWriter(
  current: (state: Follow) => boolean,
  readColor: () => string,
  report: (message: string, cause: unknown) => void
) {
  return async function apply(state: Follow, retry: boolean): Promise<void> {
    if (!current(state)) {
      return;
    }
    const { layer, tool } = state;
    const expectedVersion = layer.version;
    const requested = readColor();
    if (layer.style?.strokeColor === requested) {
      return;
    }
    try {
      await layer.update({ expectedVersion, style: defaultToolStyle(tool, requested) });
      state.epoch++;
    } catch (error) {
      if (!current(state)) {
        return;
      }
      if (retry && isVersionConflict(error, layer, expectedVersion)) {
        return apply(state, false);
      }
      report('Could not apply default tool color.', error);
    }
  };
}
function isVersionConflict(error: unknown, layer: LayerInstance, version: number) {
  return (
    error instanceof GISRuntimeError &&
    error.code === 'APP_INVALID_STATE' &&
    error.stage === 'layer-update' &&
    layer.version !== version
  );
}
