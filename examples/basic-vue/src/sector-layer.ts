import { createOLLayerHandle, useOLMap } from '@gis-kit/adapter-ol';
import type { GISPlugin, LayerConfig, MapLocation } from '@gis-kit/gis-core';
import { SectorWebGLLayer } from '@gis-kit/ol-extensions';
import {
  frequencyField,
  migrateSectorLegend,
  toSectorBaseStyle,
  toSectorLegend,
} from './sector-style.js';

function readSource(config: LayerConfig): { url: string; location?: MapLocation } {
  const source = config.source;
  if (
    !source ||
    typeof source !== 'object' ||
    !('url' in source) ||
    typeof source.url !== 'string' ||
    !source.url.trim()
  ) {
    throw new Error('扇区图层需要 source.url');
  }
  if (!('extent' in source) || source.extent === undefined) return { url: source.url };
  const extent = source.extent;
  if (
    !Array.isArray(extent) ||
    extent.length !== 4 ||
    !extent.every((value) => typeof value === 'number' && Number.isFinite(value))
  ) {
    throw new Error('扇区图层的 source.extent 需要四个有限的经纬度值');
  }
  const [west, south, east, north] = extent as number[];
  if (
    west < -180 ||
    east > 180 ||
    south < -85.051129 ||
    north > 85.051129 ||
    west >= east ||
    south >= north
  ) {
    throw new Error('扇区图层的 source.extent 经纬度范围无效');
  }
  return {
    url: source.url,
    location: { extent: [west, south, east, north], projection: 'EPSG:4326' },
  };
}

export const sectorPlugin: GISPlugin = {
  name: 'business-sector',
  install(app, _options, resources) {
    app.registerLayerType(
      'sector-webgl',
      {
        normalize(config) {
          readSource(config);
          toSectorBaseStyle(config.style);
          const legend = config.legend && migrateSectorLegend(config.legend);
          toSectorLegend(legend);
          return legend ? { ...config, legend } : config;
        },
        async create(context, config) {
          const { url, location } = readSource(config);
          const map = useOLMap(app);
          if (map.getView().getProjection().getCode() !== 'EPSG:3857') {
            throw new Error('扇区图层需要 EPSG:3857 地图视图');
          }
          let palette = toSectorLegend(config.legend);
          const layer = new SectorWebGLLayer({
            fields: { id: 'cellId', azimuth: 'azimuth', frequency: frequencyField },
            geometry: { radius: 100, ringGap: 30, maxRings: 3, angles: [60] },
            style: { ...toSectorBaseStyle(config.style), legend: palette },
          });
          let stopSelection: (() => void) | undefined;
          const dispose = () => {
            try {
              stopSelection?.();
            } finally {
              layer.dispose();
            }
          };
          // The factory owns the layer until it has returned a Runtime handle.
          let unregisterPending: (() => void) | undefined;
          try {
            unregisterPending = resources.add(dispose);
            await layer.setData(url);
            const frequencies = layer.getFrequencyValues();
            let baseStyle = layer.getBaseStyle();
            stopSelection = app.interactions.onSelect((selected) => {
              const businessLayer = !selected?.source || selected.source === 'layer';
              const id = businessLayer && selected?.layerId === config.id ? selected.id : undefined;
              layer.setHighlight(id ?? null);
            });
            const handle = createOLLayerHandle(context, layer, config, {
              dispose,
              async applyStyleAsync({ style, legend }, signal) {
                const nextPalette = legend === undefined ? palette : toSectorLegend(legend);
                const paletteChanged = JSON.stringify(nextPalette) !== JSON.stringify(palette);
                if (style === undefined && !paletteChanged) return;
                await layer.setStyle(
                  {
                    ...(style === undefined ? {} : toSectorBaseStyle(style)),
                    ...(paletteChanged ? { legend: nextPalette } : {}),
                  },
                  signal
                );
                return {
                  commit() {
                    palette = nextPalette;
                    baseStyle = layer.getBaseStyle();
                  },
                  async rollback() {
                    await layer.setStyle(
                      {
                        ...(style === undefined ? {} : baseStyle),
                        ...(paletteChanged ? { legend: palette } : {}),
                      },
                      signal
                    );
                  },
                };
              },
              capabilities: {
                ...(location && { location: { getDataLocation: () => location } }),
                styling: {
                  getStyle: () => baseStyle,
                  editable: true,
                  thematic: ['category'],
                },
                attributes: {
                  getFields: () => [{ name: frequencyField, type: 'number' }],
                  getFieldValues: (field) => (field === frequencyField ? frequencies : []),
                },
                legend: {
                  resolveLegend(legend) {
                    if (!legend.useLayerStyle || legend.items?.length !== 1 || legend.field) {
                      return legend;
                    }
                    const color = baseStyle?.fillColor;
                    return { ...legend, items: [{ ...legend.items[0]!, color }] };
                  },
                },
              },
            });
            const getMetadata = handle.getMetadata;
            handle.getMetadata = () => ({ ...getMetadata?.(), styleGeometry: 'sector' });
            handle.identify = ({ pixel, signal }) => {
              if (signal.aborted) return [];
              return layer.pick(map, [pixel[0], pixel[1]]).hits.map((hit) => ({
                id: hit.recordId,
                title: String(hit.recordId),
                properties: hit.properties,
              }));
            };
            return handle;
          } catch (error) {
            dispose();
            throw error;
          } finally {
            unregisterPending?.();
          }
        },
      },
      resources
    );
  },
};
