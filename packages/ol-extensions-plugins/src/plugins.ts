import type { GISPlugin } from '@gis-kit/gis-core';
import { createSectorDefinition } from './sector/sector-runtime.js';

export interface SectorPluginOptions {
  readonly loadTimeoutMs?: number;
}

export interface OLExtensionsPluginOptions {
  readonly sector?: false | SectorPluginOptions;
}

function sectorTimeout({ loadTimeoutMs = 120_000 }: SectorPluginOptions): number {
  if (!Number.isInteger(loadTimeoutMs) || loadTimeoutMs < 1 || loadTimeoutMs > 2_147_483_647) {
    throw new RangeError('Sector loadTimeoutMs must be an integer between 1 and 2147483647.');
  }
  return loadTimeoutMs;
}

function extensionsPlugin(name: string, loadTimeoutMs: number | false): GISPlugin {
  return {
    name,
    dependencies: ['openlayers-adapter'],
    install(app, _options, resources) {
      if (loadTimeoutMs !== false) {
        app.registerLayerType(
          'sector-webgl',
          createSectorDefinition({ app, resources, loadTimeoutMs }),
          resources
        );
      }
    },
  };
}

export function createSectorWebGLPlugin(options: SectorPluginOptions = {}): GISPlugin {
  return extensionsPlugin('sector-webgl-runtime', sectorTimeout(options));
}

export function createOLExtensionsPlugin({ sector }: OLExtensionsPluginOptions = {}): GISPlugin {
  return extensionsPlugin(
    'ol-extensions-plugins',
    sector === false ? false : sectorTimeout(sector ?? {})
  );
}
