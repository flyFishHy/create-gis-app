import type { InjectionKey, ComputedRef, ShallowRef } from 'vue';
import type { GISUIContext } from './types.js';

export const GISUIContextKey: InjectionKey<GISUIContext> = Symbol('gis-kit.gis-ui-context');
export const DockedPanelMotionKey: InjectionKey<ComputedRef<boolean>> = Symbol(
  'gis-kit.docked-panel-motion'
);
/** Scoped to a PanelHost; content contributes presentation-only header controls. */
export const PanelHeaderKey: InjectionKey<{
  badge: ShallowRef<string>;
  refresh: ShallowRef<(() => void) | undefined>;
}> = Symbol('gis-kit.panel-header');
