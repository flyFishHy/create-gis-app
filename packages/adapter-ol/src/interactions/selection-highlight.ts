import Feature, { type FeatureLike } from 'ol/Feature.js';
import type OlMap from 'ol/Map.js';
import type { EventsKey } from 'ol/events.js';
import VectorLayer from 'ol/layer/Vector.js';
import { unByKey } from 'ol/Observable.js';
import VectorSource, { type VectorSourceEvent } from 'ol/source/Vector.js';
import Style from 'ol/style/Style.js';
import Stroke from 'ol/style/Stroke.js';
import Fill from 'ol/style/Fill.js';
import CircleStyle from 'ol/style/Circle.js';
import type { FeatureReference, GISApp, LayerHighlightStyle, Unsubscribe } from '@gis-kit/gis-core';
import { findVectorFeature } from './feature-reference.js';
import { isReplacingVectorData } from '../layers/geojson/vector-data-sync.js';
import { isPlaybackWrite, watchPlaybackPosition } from '../layers/geojson/playback-geometry.js';
import { watchToolColor } from '../tools/measurement-display.js';
import { olTools } from '../tools/tool-definitions.js';

const accent = '#0284c7';
const highlightHalo = new Style({
  stroke: new Stroke({ color: '#fff', width: 7 }),
  image: new CircleStyle({ radius: 10, stroke: new Stroke({ color: '#fff', width: 6 }) }),
});
function selectionStyle(override?: LayerHighlightStyle, toolColor?: string) {
  const stroke = new Stroke({
    color: override?.strokeColor ?? toolColor ?? accent,
    width: override?.strokeWidth ?? 3,
  });
  return [
    highlightHalo,
    new Style({
      stroke,
      fill: toolColor ? undefined : new Fill({ color: '#0284c733' }),
      image: new CircleStyle({ radius: 10, stroke }),
    }),
  ];
}

/** An unmanaged vector layer is rendered above business layers and stays out of their order. */
export class OLSelectionHighlight {
  private readonly marker = new Feature();
  private toolColor?: string;
  private selected?: { id: string; tool: boolean };
  private readonly stopLayerChanges: Unsubscribe;
  readonly layer = new VectorLayer({
    source: new VectorSource({ features: [this.marker] }),
    style: selectionStyle(),
  });
  private sourceListeners: EventsKey[] = [];
  private stopPosition?: Unsubscribe;
  private readonly stopSelection: Unsubscribe;
  private readonly stopToolColor: Unsubscribe;

  constructor(
    private readonly map: OlMap,
    private readonly app: Pick<GISApp, 'interactions' | 'layers'>
  ) {
    this.layer.setMap(map);
    this.stopToolColor = watchToolColor(map, (color) => {
      this.toolColor = color;
      if (this.selected?.tool) {
        this.refreshStyle();
      }
    });
    this.stopLayerChanges = app.layers.subscribe(({ id, type }) => {
      if ((type === 'update' || type === 'visibility') && id === this.selected?.id) {
        this.refreshStyle();
      }
    });
    this.stopSelection = app.interactions.onSelect((feature) => this.select(feature));
    this.select(app.interactions.getSelection());
  }

  dispose(): void {
    this.stopLayerChanges();
    this.stopSelection();
    this.stopToolColor();
    this.select(undefined);
    this.layer.setMap(null);
  }

  private refreshStyle(): void {
    if (!this.selected) {
      return;
    }
    const { id, tool } = this.selected;
    const override = this.app.layers.get(id)?.highlightStyle;
    this.marker.setStyle(selectionStyle(override, tool ? this.toolColor : undefined));
  }

  private select(reference: FeatureReference | undefined): void {
    unByKey(this.sourceListeners);
    this.stopPosition?.();
    this.stopPosition = undefined;
    this.sourceListeners = [];
    this.selected = undefined;
    this.marker.setGeometry(undefined);
    if (!reference || (reference.source && reference.source !== 'layer')) {
      return;
    }

    const layer = this.map
      .getLayers()
      .getArray()
      .find((item) => item.get('gisLayerId') === reference.layerId);
    if (!(layer instanceof VectorLayer)) {
      return;
    }
    const source = layer.getSource();
    const feature = findVectorFeature(source, reference);
    if (!source || !feature) {
      return;
    }

    const isToolResult = olTools.some(
      (tool) =>
        tool.id === feature.get('gisToolId') && tool.type === feature.getGeometry()?.getType()
    );
    this.selected = { id: reference.layerId, tool: isToolResult };
    this.refreshStyle();
    const syncGeometry = () => {
      if (isReplacingVectorData(source) || isPlaybackWrite(source)) {
        return;
      }
      if (!source.hasFeature(feature) || !this.app.layers.canSelectFeature(reference)) {
        this.app.interactions.clearSelection();
        return;
      }
      this.marker.setGeometry(feature.getGeometry()?.clone());
    };
    const syncSelected = (event: VectorSourceEvent<FeatureLike>) => {
      if (event.feature === feature) {
        syncGeometry();
      }
    };
    this.sourceListeners = [
      source.on('changefeature', syncSelected),
      source.on('removefeature', syncSelected),
      source.on('clear', syncGeometry),
      layer.on('change:source', () => this.app.interactions.clearSelection()),
    ];
    this.stopPosition = watchPlaybackPosition(feature, syncGeometry);
    this.marker.setGeometry(feature.getGeometry()?.clone());
  }
}
