import type {
  FieldObservation,
  LayerField,
  LayerHighlightStyle,
  LayerStyle,
  LayerConfig,
  LayerStyleDescriptor,
  LayerTimeDimension,
  LayerTimeFilter,
  LayerUpdate,
} from './layer.js';
import type { LegendDefinition, LegendValue } from './legend.js';
import type { MapLocation } from './map.js';
import type { LayerPlaybackPort } from './time.js';
import type { FeatureReference, LayerIdentifyHit, LayerIdentifyQuery } from './interaction.js';

interface FeatureMethods {
  identify?(
    query: LayerIdentifyQuery
  ): readonly LayerIdentifyHit[] | Promise<readonly LayerIdentifyHit[]>;
  canSelectFeature?(feature: FeatureReference): boolean;
}

interface StylingMethods {
  getStyle?(): LayerStyle | undefined;
}

interface AttributesMethods {
  getFields?(): readonly LayerField[];
  getFieldValues?(field: string): readonly LegendValue[];
  /** Return a frozen snapshot with one entry per feature, without engine objects. */
  getFieldObservations?(field: string): readonly FieldObservation[] | undefined;
}

interface LocationMethods {
  /** Current finite data coverage, preferably in the current map projection. */
  getDataLocation?(): MapLocation | undefined;
}

interface LegendReadMethods {
  resolveLegend?(legend: LegendDefinition): LegendDefinition;
}

interface TemporalMethods {
  getTimeDimensions?(): readonly LayerTimeDimension[];
  getTimeFilter?(): LayerTimeFilter | undefined;
  setTimeFilter?(filter: LayerTimeFilter | undefined): void;
}

interface LegendFilterMethods {
  supportsLegendFilter?(): boolean;
  getLegendFilter?(): string | undefined;
  setLegendFilter?(ruleId: string | undefined): void;
}

/** Engine handle. Inherited flat methods are supported for legacy adapters. */
export interface MapLayerHandle
  extends
    FeatureMethods,
    AttributesMethods,
    TemporalMethods,
    StylingMethods,
    LocationMethods,
    LegendReadMethods,
    LegendFilterMethods {
  setVisible(visible: boolean): void;
  setZIndex(zIndex: number): void;
  /** Synchronously applies the entire patch, restoring previous engine state on failure. */
  commitUpdate?(patch: EngineLayerPatch): undefined;
  /** Applies the entire patch asynchronously. The signal is aborted when the layer is disposed. */
  commitUpdateAsync?(patch: EngineLayerPatch, signal: AbortSignal): Promise<void>;
  /** Legacy update hook. Core still applies the common visibility and order setters. */
  update?(patch: EngineLayerPatch): void | Promise<void>;
  dispose(): void | Promise<void>;
  getMetadata?(): Readonly<Record<string, unknown>>;
  readonly capabilities?: Readonly<Partial<LayerCapabilities>>;
  readonly configExport?: LayerConfigExport;
  readonly playback?: LayerPlaybackPort;
}

export interface LayerConfigExport {
  /** Pure projection of the options a successful engine update will commit. */
  projectOptions?(
    previous: LayerConfig['options'],
    patch: NonNullable<LayerUpdate['options']>
  ): LayerConfig['options'];
  /** Read the adapter's current data in a source form that can recreate the layer. */
  getInlineSource?(): LayerConfig['source'];
}

export type EngineLayerPatch = Omit<
  LayerUpdate,
  'expectedVersion' | 'legends' | 'activeLegendId' | 'defaultLegendId'
>;

export interface LayerOpacityCapability {
  getOpacity(): number;
  /** Writes synchronously. Core may call this again to restore a previous value. */
  setOpacity(value: number): undefined;
}

type AtLeastOne<Methods> = {
  [Key in keyof Methods]-?: Required<Pick<Methods, Key>> & Omit<Methods, Key>;
}[keyof Methods];

export interface LayerCapabilities {
  readonly opacity: LayerOpacityCapability;
  readonly feature: AtLeastOne<FeatureMethods>;
  readonly attributes: AtLeastOne<AttributesMethods>;
  readonly location: Required<LocationMethods>;
  readonly legend: AtLeastOne<LegendReadMethods & LegendFilterMethods>;
  readonly temporal: AtLeastOne<TemporalMethods>;
  readonly styling: Required<StylingMethods> & {
    /** The handle accepts complete base styles through its update hook. */
    readonly editable?: true;
    readonly highlight?: readonly (keyof LayerHighlightStyle)[];
    getStyleDescriptor?(): LayerStyleDescriptor | undefined;
    /** True supports both rule types, or list the supported subset. */
    readonly thematic?: true | readonly ('category' | 'interval')[];
  };
}
