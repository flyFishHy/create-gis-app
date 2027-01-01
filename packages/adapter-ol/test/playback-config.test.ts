import { expectTypeOf, it } from 'vitest';
import type { SeriesSpec, SamplingOptions } from '@gis-kit/temporal-core';
import type {
  LayerConfig,
  LayerTimeAxis,
  LayerUpdate,
  PlaybackRef,
  TimeConfig,
} from '@gis-kit/gis-core';
import type {
  GeoJSONLayerConfig,
  OLLayerConfig,
  TemporalGeoJSONLayerConfig,
  XYZLayerConfig,
} from '../src/index.js';

it('preserves required sources on existing OL types and isolates the new track shapes', () => {
  const axis = {
    source: { type: 'ref', key: 'rows' },
    joinField: 'id',
    timeField: 'ts',
  } as const satisfies LayerTimeAxis;
  const layer = { id: 'cars', type: 'geojson', timeAxis: axis } as const;
  const track = {
    ...layer,
    timeAxis: { ...axis, position: { x: 'lon', y: 'lat' }, fields: ['speed'] },
  } satisfies TemporalGeoJSONLayerConfig;
  const fixed = {
    ...layer,
    source: { type: 'ref', key: 'points' },
  } satisfies TemporalGeoJSONLayerConfig;

  expectTypeOf<GeoJSONLayerConfig['source']['type']>().toEqualTypeOf<'inline' | 'url'>();
  expectTypeOf<undefined>().not.toMatchTypeOf<OLLayerConfig['source']>();
  expectTypeOf<PlaybackRef>().not.toMatchTypeOf<GeoJSONLayerConfig['source']>();
  expectTypeOf<TemporalGeoJSONLayerConfig>().toMatchTypeOf<LayerConfig>();
  expectTypeOf(track).not.toMatchTypeOf<OLLayerConfig>();
  expectTypeOf(fixed).not.toMatchTypeOf<GeoJSONLayerConfig>();
  expectTypeOf(layer).not.toMatchTypeOf<TemporalGeoJSONLayerConfig>();
  expectTypeOf<XYZLayerConfig['timeAxis']>().toEqualTypeOf<undefined>();
  expectTypeOf<'type'>().not.toMatchTypeOf<keyof LayerTimeAxis>();
  expectTypeOf<'timeAxis'>().not.toMatchTypeOf<keyof LayerUpdate>();
  expectTypeOf<SamplingOptions>().toEqualTypeOf<Pick<LayerTimeAxis, keyof SamplingOptions>>();
  type RowMapping = Omit<SeriesSpec, 'recordField'>;
  expectTypeOf<RowMapping>().toEqualTypeOf<Pick<LayerTimeAxis, keyof RowMapping>>();
  expectTypeOf<TimeConfig['range']>().toEqualTypeOf<
    { readonly start: number; readonly end: number } | undefined
  >();
});
