# create-gis-app

Framework-independent GIS application runtime with an official Vue UI and map
engine adapters kept in separate workspace packages.

```ts
import { createGISApp } from '@gis-kit/gis-core'
import { createOLAdapter } from '@gis-kit/adapter-ol'
import { createOLExtensionsPlugin } from '@gis-kit/ol-extensions-plugins'
import { createVueUI } from '@gis-kit/ui-vue'

const app = createGISApp({ id: 'demo' })
app.use(createOLAdapter())
app.use(createOLExtensionsPlugin())
app.use(createVueUI())
await app.init(appConfig)
await app.mount('#app')
```

UI defaults can be supplied through `createVueUI({ config })`; explicit
`appConfig.ui` fields override them. Layer legends belong to `layers[].legend`.
Existing Vue hosts can render `GISWorkspace` instead of invoking mount themselves;
see the [UI API](doc/vue-ui-api.md) for lifecycle and ownership rules.

## Workspace

- `packages/core` — Runtime lifecycle, plugin and resource management,
  configuration validation, map/layer services, datasets, interactions, and events.
- `packages/adapter-ol` — OpenLayers 10.11 adapter with XYZ, WMS, WMTS, and GeoJSON layer types.
- `packages/temporal-core` — internal sampling and indexing for [GeoJSON attribute and track playback](doc/temporal-playback.md). Try the [control-free example](examples/basic-vue/temporal.html) at `/temporal.html` on the Basic Vue dev server.
- `packages/ui-vue` — Vue 3 UI adapter with Docked and Overlay dashboard layouts, layer style and legend editing, and searchable feature picks.
- `packages/ol-vue` — optional OL result-list integration ([API](doc/ol-vue-api.md)).
- `packages/ol-extensions` — standalone OpenLayers Sector and Grid WebGL layers.
- `packages/ol-extensions-plugins` — official Runtime registration for extended OpenLayers layer types.
- `packages/geojson-style-kit` — `@gis-kit/thematic` field statistics and legend generation.
- `packages/spatial-analysis` — [`@gis-kit/spatial-analysis`](packages/spatial-analysis) sparse grid aggregation, columnar results, and browser Worker execution.

See the [Basic Vue Runtime example](examples/basic-vue),
[standalone Sector example](examples/sector-webgl),
[standalone Grid example](examples/grid-webgl), and
[spatial analysis SDK example](examples/spatial-analysis).

## Development

Install workspace dependencies with `pnpm install`, then build all packages
with `pnpm build`. Run package type checks with `pnpm typecheck`, the unit,
component, and integration suite with `pnpm test`.

- `pnpm lint` checks JavaScript, TypeScript, and Vue SFCs with the root ESLint flat config.
- `pnpm lint:fix` applies ESLint's automatic fixes.
- `pnpm format` formats source, tests, examples, templates, styles, HTML, and project JSON/YAML.
- `pnpm format:check` verifies formatting without writing files.
- `pnpm check` runs lint, the quality baseline, formatting verification, type checks, tests, and builds.

Prettier uses single quotes, two-space indentation, no semicolons where JavaScript
allows it, a print width of 100, ES5 trailing commas, and LF line endings. The
formatting scripts skip generated files and the pnpm lockfile.

## Resources

- [Runtime API reference](doc/runtime-api.md)
- [Vue UI API reference](doc/vue-ui-api.md)
- [CSS theme tokens](doc/vue-ui-theme-tokens.md)
- [Compatibility and version policy](doc/compatibility.md)
- [GIS app config JSON Schema](schemas/gis-app-config.schema.json)
- [Basic Vue example](examples/basic-vue)
- [Core plugin template](templates/core-plugin)

Architecture and implementation baselines are documented in
[`doc/create-gis-app-runtime-api-design.md`](doc/create-gis-app-runtime-api-design.md)
and [`doc/create-gis-app-vue-ui-api-design.md`](doc/create-gis-app-vue-ui-api-design.md).
