import type { GISPlugin, LayerTypeDefinition, GISApp, ResourceScope } from '@gis-kit/gis-core';
import { createGridDefinition } from './grid/grid-runtime.js';
import { createSectorDefinition } from './sector/sector-runtime.js';

export interface SectorPluginOptions {
  readonly loadTimeoutMs?: number;
}

export interface GridPluginOptions {
  readonly loadTimeoutMs?: number;
}

export interface OLExtensionsPluginOptions {
  readonly sector?: false | SectorPluginOptions;
  readonly grid?: false | GridPluginOptions;
}

interface Registration {
  readonly app: GISApp;
  readonly resources: ResourceScope;
  readonly loadTimeoutMs: number;
}

interface LayerRegistration {
  readonly type: string;
  readonly loadTimeoutMs: number;
  readonly definition: (registration: Registration) => LayerTypeDefinition;
}

function timeout({ loadTimeoutMs = 120_000 }: GridPluginOptions, name: string): number {
  if (!Number.isInteger(loadTimeoutMs) || loadTimeoutMs < 1 || loadTimeoutMs > 2_147_483_647) {
    throw new RangeError(name + ' loadTimeoutMs must be an integer between 1 and 2147483647.');
  }
  return loadTimeoutMs;
}

function extensionsPlugin(name: string, layers: readonly LayerRegistration[]): GISPlugin {
  return {
    name,
    dependencies: ['openlayers-adapter'],
    install(app, _options, resources) {
      for (const { type, loadTimeoutMs, definition } of layers) {
        app.registerLayerType(type, definition({ app, resources, loadTimeoutMs }), resources);
      }
    },
  };
}

function sectorRegistration(options: SectorPluginOptions): LayerRegistration {
  return {
    type: 'sector-webgl',
    loadTimeoutMs: timeout(options, 'Sector'),
    definition: createSectorDefinition,
  };
}

function gridRegistration(options: GridPluginOptions): LayerRegistration {
  return {
    type: 'grid-webgl',
    loadTimeoutMs: timeout(options, 'Grid'),
    definition: createGridDefinition,
  };
}

export function createSectorWebGLPlugin(options: SectorPluginOptions = {}): GISPlugin {
  return extensionsPlugin('sector-webgl-runtime', [sectorRegistration(options)]);
}

export function createGridWebGLPlugin(options: GridPluginOptions = {}): GISPlugin {
  return extensionsPlugin('grid-webgl-runtime', [gridRegistration(options)]);
}

export function createOLExtensionsPlugin({
  sector,
  grid,
}: OLExtensionsPluginOptions = {}): GISPlugin {
  const registration: LayerRegistration[] = [];
  if (sector !== false) {
    registration.push(sectorRegistration(sector ?? {}));
  }
  if (grid !== false) {
    registration.push(gridRegistration(grid ?? {}));
  }
  return extensionsPlugin('ol-extensions-plugins', registration);
}
