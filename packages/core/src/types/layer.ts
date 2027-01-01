import type { JsonValue, Unsubscribe } from './common.js';
import type { MapLocation } from './map.js';
import type { AppContext } from './app.js';
import type { ResourceScope } from './plugin.js';
import type { FeaturePickCandidate, FeatureReference, LayerIdentifyQuery } from './interaction.js';
import type { LegendDefinition, LegendValue } from './legend.js';
import type { MapLayerHandle } from './layer-handle.js';
import type { LayerTimeAxis } from './time.js';

export type LayerStyleSymbol = 'circle' | 'line' | 'fill' | 'sector';

export interface LayerStyleDescriptor {
  readonly symbol: LayerStyleSymbol;
  readonly editableProperties: readonly (keyof LayerStyle)[];
}

/** Independent selection overrides. Colors use CSS hex, widths use CSS pixels. */
export interface LayerHighlightStyle {
  readonly strokeColor?: string;
  readonly strokeWidth?: number;
}

export interface LayerStyle {
  readonly fillColor?: string;
  readonly fillOpacity?: number;
  readonly strokeOpacity?: number;
  readonly strokeColor?: string;
  readonly strokeWidth?: number;
  readonly lineDash?: 'solid' | 'dashed' | 'dotted';
  readonly lineCap?: 'round' | 'butt' | 'square';
  readonly pointRadius?: number;
}

export interface LayerField {
  readonly name: string;
  readonly type: 'string' | 'number' | 'boolean';
  /** Observed scalar types when the field is mixed, in legacy type precedence order. */
  readonly valueTypes?: readonly LayerField['type'][];
}

/** One loaded feature's attribute value, projected away from the map engine. */
export type FieldObservation = LegendValue | null | undefined | { readonly kind: 'invalid' };

export interface LayerConfig {
  readonly highlightStyle?: LayerHighlightStyle;
  readonly style?: LayerStyle;
  readonly legend?: LayerLegend;
  readonly legends?: readonly LayerLegendEntry[];
  readonly activeLegendId?: string | null;
  readonly defaultLegendId?: string | null;
  readonly id: string;
  readonly type: string;
  readonly title?: string;
  readonly visible?: boolean;
  readonly zIndex?: number;
  readonly source?: JsonValue;
  readonly timeAxis?: LayerTimeAxis;
  readonly options?: Readonly<Record<string, JsonValue>>;
  readonly children?: readonly LayerConfig[];
}

export interface LayerUpdate {
  readonly highlightStyle?: LayerHighlightStyle | null;
  readonly style?: LayerStyle;
  /** Checked inside the layer's update queue before applying any engine changes. */
  readonly expectedVersion?: number;
  readonly legend?: LayerLegend | null;
  readonly legends?: readonly LayerLegendEntry[];
  readonly activeLegendId?: string | null;
  readonly defaultLegendId?: string | null;
  readonly title?: string;
  readonly visible?: boolean;
  readonly zIndex?: number;
  readonly options?: Readonly<Record<string, JsonValue>>;
}

export interface LayerAppearance {
  readonly highlightStyle?: LayerHighlightStyle;
  readonly style?: LayerStyle;
  readonly legends: readonly LayerLegendEntry[];
  readonly activeLegendId: string | null;
  readonly defaultLegendId: string | null;
}

export interface ExportLayerConfigOptions {
  /** Reference uses the declared sources. Inline-live snapshots supported datasets. */
  readonly dataPolicy?: 'reference' | 'inline-live';
  /** Resolve relative resource URLs against this base when exporting a portable file. */
  readonly baseUrl?: string;
}

export interface LayerAddOptions {
  /** Exclude this runtime layer and its descendants from scene exports. */
  readonly transient?: boolean;
}

/** A discrete, UTC-normalized date/time field exposed by a layer adapter. */
export interface LayerTimeDimension {
  readonly field: string;
  readonly values: readonly number[];
}

/** Inclusive epoch-millisecond range applied to one layer date/time field. */
export interface LayerTimeFilter {
  readonly field: string;
  readonly start: number;
  readonly end: number;
}

/** Lease a layer while an adapter changes the data it uses. */
export interface LayerDataChange {
  commit(): void;
  dispose(): void;
}

export interface LayerInstance {
  readonly highlightStyle?: LayerHighlightStyle;
  getInitialAppearance(): LayerAppearance;
  beginDataChange?(): LayerDataChange;
  readonly style: LayerStyle | undefined;
  getHighlightProperties?(): readonly (keyof LayerHighlightStyle)[];
  supportsStyleEditing?(): boolean;
  getStyleDescriptor?(): LayerStyleDescriptor | undefined;
  supportsThematicEditing?(): boolean;
  getThematicLegendTypes?(): readonly ('category' | 'interval')[];
  /** Stored legend definition before adapter presentation is resolved. */
  readonly legendConfig?: LayerLegend;
  readonly legends: readonly LayerLegendEntry[];
  readonly activeLegendId: string | null;
  readonly defaultLegendId: string | null;
  getFields(): readonly LayerField[];
  getFieldValues(field: string): readonly LegendValue[];
  /** Full loaded-source snapshot. Undefined when unavailable. */
  getFieldObservations(field: string): readonly FieldObservation[] | undefined;
  readonly version: number;
  readonly legend: LegendDefinition | undefined;
  readonly id: string;
  readonly type: string;
  readonly title?: string;
  readonly status: 'created' | 'loading' | 'ready' | 'error' | 'disposed';
  /** Whether this layer and its descendants are excluded from scene export. */
  readonly transient?: boolean;
  readonly visible: boolean;
  /** This layer's visibility setting before applying ancestor group gates. */
  readonly ownVisible: boolean;
  readonly parentId: string | null;
  readonly childIds: readonly string[];
  readonly zIndex: number;
  setVisibility(visible: boolean): void;
  getTimeDimensions(): readonly LayerTimeDimension[];
  getTimeFilter(): LayerTimeFilter | undefined;
  setTimeFilter(filter: LayerTimeFilter | undefined): void;
  supportsLegendFilter(): boolean;
  getLegendFilter(): string | undefined;
  setLegendFilter(ruleId: string | undefined): void;
  update(patch: LayerUpdate): Promise<void>;
  dispose(): Promise<void>;
  getMetadata(): Readonly<Record<string, unknown>>;
}

/** Resources registered here are released on failed creation or with the returned handle. */
export interface LayerCreationContext {
  readonly signal: AbortSignal;
  readonly resources: ResourceScope;
}

export interface LayerTypeDefinition {
  /** Validate or normalize the adapter-specific fields before any layer factory runs. */
  normalize?(config: LayerConfig): LayerConfig;
  create(
    context: AppContext,
    config: LayerConfig,
    creation?: LayerCreationContext
  ): MapLayerHandle | Promise<MapLayerHandle>;
}

export interface LayerTreeItem {
  readonly id: string;
  readonly kind: 'group' | 'leaf';
  readonly parentId: string | null;
  readonly children: readonly LayerTreeItem[];
}

export interface LayerMoveIntent {
  readonly targetId: string;
  /** Position in the Runtime's back-to-front order. */
  readonly position: 'before' | 'after';
}

export interface LayerService {
  getTree(): readonly LayerTreeItem[];
  getChildren(id: string): readonly LayerInstance[];
  getLeaves(id: string): readonly LayerInstance[];
  canSelectFeature(feature: FeatureReference): boolean;
  identify(
    id: string,
    query: LayerIdentifyQuery
  ): Promise<readonly FeaturePickCandidate[]> | undefined;
  getDataLocation(id: string): MapLocation | undefined;
  add(config: LayerConfig, options?: LayerAddOptions): Promise<LayerInstance>;
  addChild(groupId: string, config: LayerConfig): Promise<LayerInstance>;
  remove(id: string): Promise<void>;
  update(id: string, patch: LayerUpdate): Promise<void>;
  get(id: string): LayerInstance | undefined;
  has(id: string): boolean;
  list(): LayerInstance[];
  exportConfig(options?: ExportLayerConfigOptions): readonly LayerConfig[];
  /** Preflight declared layers with the currently registered layer types. */
  validateConfig(configs: readonly LayerConfig[]): void;
  setVisibility(id: string, visible: boolean): void;
  /** A shared value, null for mixed leaves, or undefined when unsupported. */
  getOpacity(id: string): number | null | undefined;
  setOpacity(id: string, opacity: number): Promise<void>;
  setOrder(ids: string[]): void;
  move(id: string, intent: LayerMoveIntent): void;
  clear(): Promise<void>;
  subscribe(
    listener: (event: {
      type: 'add' | 'remove' | 'update' | 'order' | 'visibility';
      id?: string;
      visible?: boolean;
      /** The state revision produced by this mutation, even during observer reentry. */
      revision?: number;
    }) => void
  ): Unsubscribe;
}

export type LayerLegend = Omit<LegendDefinition, 'id' | 'layerId'> & { readonly id?: string };
export type LayerLegendEntry = LayerLegend & { readonly id: string };
