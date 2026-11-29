import { createOLLayerHandle, useOLMap } from '@joinmap/adapter-ol';
import type { GISPlugin, LayerConfig, MapLocation } from '@joinmap/gis-core';
import { SectorWebGLLayer } from '@joinmap/ol-extensions';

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
          return config;
        },
        async create(context, config) {
          const { url, location } = readSource(config);
          const map = useOLMap(app);
          if (map.getView().getProjection().getCode() !== 'EPSG:3857') {
            throw new Error('扇区图层需要 EPSG:3857 地图视图');
          }
          const items =
            config.legend?.type === 'category'
              ? (config.legend.items ?? []).flatMap(({ id, color }) => {
                  const value = Number(id);
                  return color && Number.isFinite(value) && value > 0 ? [{ value, color }] : [];
                })
              : [];
          const layer = new SectorWebGLLayer({
            fields: { id: 'cellId', azimuth: 'azimuth', frequency: 'frequency' },
            geometry: { radius: 100, ringGap: 30, maxRings: 3, angles: [60] },
            style: {
              legend: items.length ? { type: 'category', field: 'frequency', items } : null,
            },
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
            stopSelection = app.interactions.onSelect((selected) => {
              const businessLayer = !selected?.source || selected.source === 'layer';
              const id = businessLayer && selected?.layerId === config.id ? selected.id : undefined;
              layer.setHighlight(id ?? null);
            });
            const handle = createOLLayerHandle(context, layer, config, {
              dispose,
              capabilities: location
                ? { location: { getDataLocation: () => location } }
                : undefined,
            });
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
