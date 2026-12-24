# Runtime API reference

Core is independent of Vue and OpenLayers. It owns lifecycle, configuration,
layer/data/interaction services and business search registrations.

## Application lifecycle

```ts
const app = createGISApp({ id: 'demo' })
app.use(createOLAdapter())
app.use(createVueUI())
app.search.registerProvider(searchProvider)
await app.init(appConfig)
await app.mount('#app')
await app.unmount()
await app.dispose()
```

use synchronously registers plugins in created; init normalizes configuration,
installs plugins in dependency order, runs asynchronous onInit hooks, loads data
and creates maps/layers. mount requires a UI adapter. UI unmount is reversible;
dispose is terminal/idempotent. Failed init cleans up and cannot be retried.
Registrations belong to their ResourceScope and clean up in reverse order.
Never put engine objects, Vue components or functions into JSON configuration.

The optional `title.subtitle` string supplies the Vue dashboard header badge.
Existing title configurations with `content` and `icon` remain valid.

Selection and map-view writes reject once shutdown starts; retained view facades
check lifecycle on every call. During cleanup, map reads, clearing selection and
detaching the target remain available until their resources are released. Final
snapshots remain readable after disposal; event and selection listeners are then
released and late subscriptions are inert.

Registration validates the owner scope and rolls back if binding its cleanup
fails. Map adapter registration belongs to the plugin scope, with detachment
deferred until map destruction when the engine is still in use by layer cleanup.
Map listener cleanup failures do not prevent engine destruction.

Plugins own registrations and listeners through the scope passed to
`install(app, options, resources)`. `app.context.resources` is the root scope,
for resources that live as long as the application. The first `dispose()` call
emits `app:before-dispose` synchronously before requesting cancellation of pending
data and layer work. Listeners may read the latest committed state and must avoid
runtime mutations. Normal scene export restrictions still apply, including the
busy error during a layer mutation. Disposal calls from listeners return the
same promise, and listener exceptions are reported through `app:error`. Runtime
waits for pending work to unwind, releases plugin scopes in reverse installation
order, clears layers before destroying the map, then releases the root scope.
Initialization waits for its configured layers and does not emit `app:ready`
after cancellation. Hooks and factories that ignore cancellation can delay
shutdown.

Runtime supplies `LayerCreationContext` as the third factory argument.
The `signal` supports cooperative cancellation. The `resources` scope belongs
to that factory invocation. Runtime releases it on failure or cancellation
and releases remaining registrations with the handle on success. Existing
two-argument factories and two-argument direct calls remain supported.
`LayerInstance.transient` reports the existing opt-out from scene export.
Descendants of a transient layer are also excluded, regardless of their own flag.
Removing a pending ID cancels the full unpublished addition. Removing a group
cancels pending descendants. Their reserved IDs become reusable after cleanup.

Every reported `app:error` also reaches `GISAppOptions.onError` once per emission.
Failing error listeners or callbacks cannot replace the originating failure.
Promise-returning operations still reject for callers to handle. Tool activation
failures use `TOOL_ACTIVATION_FAILED` and preserve their original cause.

## Internal modules and compatibility

`runtime/gis-app.ts` coordinates lifecycle and plugin registration.
`runtime/app-assembly.ts` connects services, context, and state.
`runtime/cleanup-coordinator.ts` settles pending work and releases resource
scopes. `interactions/feature-pick-coordinator.ts` owns identify requests,
cancellation, and picker notifications. `config/` separates application,
layer, UI, and JSON validation.

Public contracts live under `types/` and are re-exported through `types.ts` and
the package root. Errors live in `errors.ts`.

## Configuration

GISAppConfig explicitly types map, layers, data, title and ui while allowing
extension fields. `parseGISAppConfig(value: unknown)` validates/clones/freezes JSON
input; init performs the same validation. JSON Schema is in
[schemas](../schemas/gis-app-config.schema.json).

UIConfig is shared between UI defaults and application configuration. It contains
layout name, theme mode or { mode, tokens, className }, locale (zh/en), panels.
Core validates serializability/shape without importing Vue. UI chooses registered
layouts/components and resolves its defaults; current user presentation state
continues to belong to the UI adapter.

Core exposes the five `PanelPosition` values in serializable configuration.
Vue UI resolves allowed positions from panel definitions and routes panels to
workspace hosts. Header controls and mount policy live in Vue definitions.

## Search

```ts
const stop = app.search.registerProvider({
  id: 'places',
  layerIds: ['places-layer'],
  async search({ keyword, layerId, signal }) {
    return [{ id: 'one', title: keyword, layerId,
      projection: 'EPSG:4326', coordinate: [10, 20] }]
  },
})
const results = await app.search.search({ keyword: 'place', layerId: 'places-layer', signal })
stop()
```

app.search === app.context.search. Registration works before init and at runtime;
duplicate IDs fail. registerProvider accepts an optional ResourceScope and returns
an idempotent unsubscribe. listProviders/subscribe expose registration changes.
Queries have independent cancellation; starting one does not cancel another.
An aborted query rejects promptly even if a provider ignores its signal. Dispose
aborts all outstanding callers and clears registrations/listeners. Search does not
store a global result list or perform map navigation.

Partial provider failure returns successful results and reports app:error; all
providers failing rejects SEARCH_FAILED. Caller cancellation is AbortError.
No providers returns an empty result array.

SearchQuery.layerId optionally scopes a query. SearchProvider.layerIds declares the
supported layer IDs (copied/frozen at registration); dispatch excludes other scoped
providers. Omission declares a general provider that must honor query.layerId when
present. SearchResult.layerId identifies its owning layer; explicitly mismatched
results are filtered out. Unscoped calls preserve aggregation across all providers.
This contract is engine/UI independent and adds no config registry or result store.

The OL adapter automatically registers one local attribute provider per GeoJSON
layer (id `ol-geojson:<layerId>`), removing it on layer disposal. It searches scalar
properties/feature IDs case-insensitively, returns at most 50 matches with projected
locations, and reads current source features after DataSet updates. It does not
implement remote full-text search for tile/WMS services. Custom providers can be
registered for those layers using the same public contract.

SearchResult can include a `feature` reference alongside its location. The built-in
GeoJSON provider uses the same reference for map clicks and search results. The
search result `id` identifies the list entry, and `feature` identifies the object
to select. A missing `projection` means the current map projection. Prefer declaring
projection for external providers. app.map.locate(result) delegates projection
conversion to the adapter; OL supports transforming points/extents. Adapters without
a conversion hook only accept their own projection. Existing setCenter/fit remain.
Use `app.map.locate(location, { duration: 350 })` to request animation through the
adapter. Duration is a finite, non-negative number in milliseconds. Omit it or
pass zero for immediate movement. Adapters without a locate hook use immediate
positioning. OpenLayers replaces the active view animation when locating again.

## Layers and legends

Initial/dynamic layers use the same LayerService.add path. Updates serialize per
instance; deletion immediately forbids stale commits and waits for active updates
before releasing handles. Shutdown waits for updates before plugin/map cleanup.
Unsupported options updates fail rather than silently ignoring data. Custom
asynchronous handlers must eventually settle; Runtime cannot force arbitrary code
to terminate.

```ts
await app.layers.add({
  id: 'states', type: 'geojson', title: 'States',
  source: { type: 'url', url: '/states.json' },
  legend: { type: 'category', items: [
    { id: 'state', label: 'State', color: '#2563eb', symbol: 'fill' },
  ] },
})
await app.layers.update('states', { legend: nextLegend })
await app.layers.update('states', { legend: null })
```

LayerLegend reuses the existing LegendDefinition shape with optional id and no
configured layerId. Runtime supplies stable id/layerId and exposes layer.legend
and snapshot.layers[].legend. No separate global legend registry exists. Legend
input is cloned/validated/frozen; null in updates removes it. Hiding retains its
definition while UI filters it; removal releases it with the layer. GROUP legends
are supported through the same instance path. The optional handle.resolveLegend
hook lets adapters resolve a uniform style without UI knowing engine metadata.
OL applies useLayerStyle only for an explicitly opted-in, single category item.

Groups track child identity, not just reused IDs. Order updates synchronize list
and adapter order. `setOrder(ids)` accepts all registered IDs in back-to-front order
and normalizes leaf zIndex to 0..N-1, overriding earlier per-layer zIndex values.
`move(id, { targetId, position })` moves a layer relative to a sibling. In
back-to-front order, `before` puts the source behind the target and `after`
puts it in front. This operation keeps each group's descendants together and
normalizes leaf zIndex across the resulting order. An empty group can still be
moved and has no engine layer. Legacy `setOrder` continues to accept flat orders
with interleaved descendants. Initial zIndex handling follows the existing rules.
Ordering while a layer or an ancestor is being removed reports
`APP_INVALID_STATE` with `detail.reason: 'busy'`. Retry with the current list
after removal settles.
If a reorder fails during engine writes, Core keeps its last committed order and
attempts to restore the engine collection and affected leaf zIndex values.
The rejection includes `cause` and `cleanupErrors` when restoration also fails.
Temporary sketch and highlight layers are outside this order. The default UI displays front-to-back,
moves sibling layers or entire group blocks, and never reparents a child.
Domain observer failures report app:error without undoing commits.
The instance and service entry points for visibility and updates publish the same
events after the committed state is available. An update containing `visible`
publishes a visibility event. Group visibility events follow the completed cascade.
Layer events include the revision of their projected state. A state observer
can commit a newer revision before an earlier layer event is delivered.
Layer additions publish only after the entire tree is ready. If creation fails,
Core rolls back staged layers in reverse order. Adapters must safely handle
`removeLayer(handle)` after a failed attach attempt, including partial attachment.
Core attempts handle disposal even if removal throws. If rollback also fails, the
rejection retains the original failure in `cause` and lists rollback errors in
`cleanupErrors`.
Initial and dynamic additions share validation for common layer fields.
`add()` and `addChild()` capture a frozen JSON configuration tree before an
asynchronous factory runs, including nested children and inline source values.
Runtime reserves every ID in the branch before invoking its first factory.
Await `layers.clear()` for pending additions it canceled to finish cleanup
and release their reserved IDs. A factory that ignores cancellation can delay it.
Adapter-specific source fields are interpreted by the layer factory.
For GROUP, an explicit initial/update zIndex places its current leaf descendants
in a contiguous interval [zIndex, zIndex+1), preserving their relative order.
Each layer exposes its own switch as `ownVisible` and its effective visibility
as `visible`. Both are available in the layer snapshot. Effective visibility
requires the layer and every ancestor group to be enabled. A group switch
preserves descendant settings. Editing a child under a closed group changes its
setting while rendering stays hidden. Enabled groups stay enabled when empty or
when every child is disabled. Visibility event payloads report effective visibility.
`layers.addChild(groupId, config)` creates a layer under an existing group and
publishes it with its final parent. New children keep their configured setting,
inherit their parent's effective gate, and are disposed with their parent.

Without an explicit group zIndex, child zIndex values are retained. Group zIndex
reports the highest current leaf zIndex. Instances and state snapshots expose
`parentId`, `childIds`, and `zIndex`. `layers.getTree()` returns an immutable
back-to-front tree ordered by rendering zIndex, using list order to break ties.
`getChildren(id)` returns direct children in membership order. `getLeaves(id)`
returns descendant leaves in membership order, or the layer itself for a leaf ID.
Unknown IDs return an empty array for both queries.

`app.layers.exportConfig(options)` exports the committed layer tree as reusable
`LayerConfig[]`. It preserves leaf order, own visibility, committed styles,
legend schemes, options and opacity. Empty groups and branches created with
`app.layers.add(config, { transient: true })` are omitted. `app.exportScene(options)`
adds the current projection, center and zoom, and the declared application
title, tools, data sources and UI configuration. Scene export runs separately
from AppState. Rotation, filters, selection and adapter objects remain local to
the current session.

When tree traversal would reverse equal-z-index layers, the export writes
stacking ranks for the leaves to preserve their rendered and picking order.

The default `dataPolicy: 'reference'` keeps the declared URL or inline input.
`dataPolicy: 'inline-live'` requests a copy of the current GeoJSON DataSet for
each supported source. Grid, Sector, and raster layers report an unavailable live
source. Relative resource URLs retain their original form unless a `baseUrl`
is supplied. Pass the original resource resolution base when moving a file
between hosts or paths. Recognized credential settings, credential-bearing
URLs and temporary object URLs fail export with a `scene-export` diagnostic.
Raw inline feature attributes remain application data.

A handle can supply `configExport.projectOptions` to describe what a successful
options update commits, including replacement or merge semantics. It can also
supply `configExport.getInlineSource` for current data snapshots. Successful
application of options with no projection reports an export diagnostic.
Use `parseGISAppConfig()` for JSON validation and
`app.layers.validateConfig(config.layers ?? [])` to preflight the layer types
registered on an initialized app.

`layers.getOpacity(id)` returns a shared value from 0 to 1, `null` for mixed
leaf values, or `undefined` for an empty or unsupported layer. `layers.setOpacity(id, value)`
uses the same API for a leaf and a group. Group updates require every descendant
leaf to declare a synchronous `LayerOpacityCapability`. Runtime checks support
and pending updates before the first write. It restores attempted writes in
reverse order on failure and reports any compensation errors. Leaf versions and
update events are committed together after all writes succeed. A single legacy
leaf can still use its existing options update hook if it exposes numeric opacity.
Conflicts return `APP_INVALID_STATE` with `detail.reason: 'busy'`.
After the engine and versions commit, state-read failures are reported through
`app:error` at `layer-opacity-projection`. Runtime retries the snapshot once.
If the retry fails, the committed update still resolves and its layer update
events are suppressed to avoid notifying consumers against a stale snapshot.
Custom OL handles with an update preparation hook or option validator opt into
group opacity by declaring an explicit synchronous opacity capability.

`layers.getDataLocation(id)` reads current coverage through the optional
`MapLayerHandle.getDataLocation`, returning a cloned MapLocation or undefined for
unsupported/empty/non-finite coverage. A degenerate point extent becomes a coordinate.
GeoJSON handles transform current source bounds to the current view projection;
Core merges live GROUP members only when their declared projections agree. Custom
handles in a mixed-projection group must normalize first; Core does not transform.
Hidden layers remain locatable. No bounds are cached in AppState; OL only exposes
the derived hasDataLocation boolean so empty/nonempty changes refresh controls.
A GeoJSON DataSet update parses once and commits after writing successfully to
the owned VectorSource. A failed write restores the prior features, selection,
time filter, and layer version. A failed restoration reports the root cause
with cleanup errors.

```ts
const location = app.layers.getDataLocation('states')
if (location) app.map.locate(location)
const layer = app.layers.get('states')!
const expectedVersion = layer.version
await app.layers.update(layer.id, { expectedVersion, legend: nextLegend })
```

LayerInstance.version and snapshot.layers[].version increment on committed updates
and layer operations such as visibility/time filtering. Optional LayerUpdate.expectedVersion is checked inside
the serialized queue before engine changes; stale edits reject APP_INVALID_STATE.
Runtime captures a frozen JSON patch when submitted.
An edit session can call `layer.update(patch)` on the instance it opened with
`expectedVersion`. An instance that has been removed cannot edit a replacement
registered with the same ID.

`layer.supportsStyleEditing?.()` reports whether the ready instance can edit its
base style. Adapters opt in through `capabilities.styling.editable: true` alongside
`getStyle()` and a write hook that accepts a complete `LayerUpdate.style`.
Adapters can supply `capabilities.styling.getStyleDescriptor()` with a symbol and
its editable style properties. `layer.getStyleDescriptor()` exposes this optional
capability. Vue uses the descriptor in its base-style form and retains the
geometry-based fallback for older adapters.
Adapters can declare `capabilities.styling.thematic: true` for both category and
interval rendering, or an array listing a supported subset. The UI can query
`supportsThematicEditing?.()` and `getThematicLegendTypes?.()`. Use `legendConfig`
to edit the stored definition.
The existing `legend` getter continues to return the resolved display definition.
Omission preserves normal unconditional updates. The precondition is not forwarded
to the adapter. Handles can implement synchronous `commitUpdate(patch)` or asynchronous
`commitUpdateAsync(patch, signal)` to apply
the entire patch, including visibility and zIndex, and restore the previous
engine state if it fails. Core commits its metadata and version after the hook
succeeds. The synchronous commit hook takes precedence when both are present.
Runtime aborts the signal when the layer is removed or disposed.
Handles using only legacy `update` still receive the patch and Core applies the
common visibility and zIndex setters afterward. During an awaited update,
synchronous operations that would write to the same engine
layer fail with `APP_INVALID_STATE` and `detail.reason: 'busy'`. This includes
group visibility and ordering when they affect that layer.
A style/legend editor submits both in one update and retains its
draft on failure. Applications explicitly persist/export edits; init config is not
mutated or written to disk.

Adapter handles can supply `capabilities` grouped by `feature`, `attributes`,
`location`, `legend`, `temporal`, `styling`, or `opacity`. Each supplied
group must contain at least one supported method. For example, a time-dimension
reader can declare `getTimeDimensions` without declaring a filter setter.
Grouped methods take precedence over legacy flat methods in the same group.
Runtime binds legacy methods to the original handle. Runtime keeps the public
instance methods for these operations, including lifecycle and version checks
for filter writes. `EngineLayerPatch` is the patch type used by adapter hooks.

`defineLayerType({ normalize, create })` binds a pure synchronous normalizer to
a factory accepting the normalized type. Runtime validates the full initial
layer configuration after plugin initialization. Dynamic `add` and `addChild`
preflight the entire incoming branch before running any of its factories. The
normalizer may return frozen-compatible JSON fields and must preserve the
layer's ID, type, and topology. Invalid adapter fields report `CONFIG_INVALID`
with a layer ID and path. A definition with just `create` continues to receive
the common layer configuration.

OpenLayers exports `OLLayerConfig` and individual XYZ, WMS, WMTS, and GeoJSON
types for use with `satisfies`. `app.layers.add` accepts the open Core
`LayerConfig` across adapters. `createOLLayerHandle` accepts optional
capabilities, option validation, and a synchronous preparation hook returning
`apply` and `rollback` functions for engine-specific updates.

### Layer date/time capability

Date/time is an optional layer capability rather than a global Core clock. Adapters
can expose UTC-normalized discrete values through `MapLayerHandle.getTimeDimensions`
and apply an inclusive range through `setTimeFilter`. Applications consume the
engine-independent facade on `LayerInstance`:

```ts
const layer = app.layers.get('events')!
const dimension = layer.getTimeDimensions().find(item => item.field === 'observed_at')!
const current = dimension.values.at(-1)!
layer.setTimeFilter({ field: dimension.field, start: current, end: current })
layer.setTimeFilter(undefined) // clear
```

`LayerTimeDimension.values` and `LayerTimeFilter.start/end` are epoch milliseconds.
The OL GeoJSON adapter derives dimensions from ISO date/date-time strings and from
year/Unix timestamp values in date/time-named properties. Its filter affects map
rendering, hit detection and the built-in local search provider. Replacing the data
clears a filter when its time field disappears. Layer metadata
contains only dimension summaries and the active filter; raw values remain owned by
the layer capability so large timelines do not inflate AppState.

The standalone Vue time picker reports its own half-open query range through
`extensions['vue-ui'].timeSelection` or its component events. Layer filtering
uses this public Runtime capability explicitly when an application chooses to
apply a filter. Layer filter bounds are inclusive.

## Context and state

AppContextImpl has frozen service references and no app back-reference.
app.context.state provides snapshot/subscribe; no writable state API or app.state
shortcut. AppStateImpl projects layer/data metadata from owning services and stores
lifecycle/interactions internally. Snapshots are deeply frozen JSON read models,
not restore configuration; historical snapshots remain unchanged.

Fields: revision/status/map/layers/data/interactions/extensions. Layer snapshots
include current legend. Raw datasets, engine objects and pointer streams are
excluded. Subscriptions notify after commits, not immediately. Map adapters may
implement getViewState/onViewChange to report gestures and direct engine mutations.
Unsupported view fields are null. Final snapshots remain readable after disposal.

registerStateSlice(name, contributor, resources) integrates plugin JSON read models.
OL tools contribute ol-tools; Vue UI contributes vue-ui. UI services remain owners
of panel/theme/locale writes. No second writable Core UI state is introduced.

## Existing data and tools

DataService supports URL JSON/text and inline values, processors and owned datasets.
DataSet.validate runs pure validation. Adapter consumers may register a
synchronous `registerUpdateParticipant` prepare callback. Runtime applies all
prepared changes before committing the dataset and rolls back attempted changes
in reverse order if apply or finalization fails. A participant's rollback
restores any work performed by its `commit` hook. Post-commit notifications
and ordinary subscribers run after a successful update. Their exceptions are
reported through `app:error`. Reentrant updates to the same dataset are rejected.

Layer and dataset mutations publish a snapshot after committing. A projection
error is reported with one retry. If projection continues to fail, the previous
snapshot remains readable and unavailable layer events are omitted until a
healthy mutation refreshes state. Projection and observer errors do not undo
committed writes.

InteractionService owns selection and one active tool. FeatureReference.source
omitted/layer means business layer; other owners manage their own invalidation.
OL drawing and measurement results are ordinary GeoJSON features managed by
LayerService. They share selection, highlighting, and properties with other
vector features. The result controller provides
list/get/select/remove/updateGeometry/importResults/exportResults/cancel/undo/clear.
Tool results survive tool deactivation and UI remounts. createOLAdapter installs base tools internally;
there is no public createOLTools factory. Use createOLAdapter({ tools: false }) to
omit tool capability. Interactions and result layers are attached lazily as used.
useOLTools still exposes the OL-specific programmatic result controller.

Set `tools.draw.targets` with `point`, `line`, or `polygon` and
`tools.measure.targets` with `distance` or `area` to target existing inline
GeoJSON layers by ID. Each omitted key uses a default layer. Missing and
non-writable explicit targets fail on activation. The first valid result from an
unmapped tool creates only its target layer, with the completed feature already
in it. The layer joins the drawing or measurement group, created when needed.
Distance, area, and angle use the same measurement group. When both default
groups first exist, measurement is above drawing and both are above business
layers by default. Adding a child to an existing group follows that group's
current stacking position. LayerService publishes complete parent-child trees.
Default layers do not modify
`app.config`. Await `importResults()` so it can create any required default layers.
Results write through the target's dataset with GeoJSON coordinates in EPSG:4326,
while the result controller reports the coordinates and projection of the bound
vector source. Clear removes tool features and labels while preserving target
layers and other features.
Write access belongs to the original inline GeoJSON layer, source, and DataSet
instances. Removing and recreating the DataSet under the same ID or replacing the
layer's native source does not transfer write access.

**Result appearance.** Completed drawings and measurements use the destination
layer's current symbol and thematic rules, including for existing features.
Drawings show control points only during editing. Measurement vertices and
angle arcs follow the resolved stroke. Labels follow visibility, time and legend
filters, and disappear at zero layer opacity. Changing a fill or stroke's alpha
alone keeps labels visible. Selection highlighting remains separate.

Default result layers start with `--gis-map-measurement-color` (fallback
`#3b82f6`). They follow token changes until the first successful base-style
write, even a width-only change. Recreating a default layer starts fresh.
Explicit targets keep their own styles. To retain the former uniform tool
color, configure it on a dedicated target. A style patch replaces the style
object. Spread `layer.style` first to keep other resolved settings.

**Saving and restoring.** Default groups are transient and excluded from
workspace scenes. `exportResults()` transfers geometry and metrics without
appearance. Imported features use the destination style. For persistent results
use an explicit writable layer (angle has no configurable target).
`captureWorkspaceConfig(app, { mode: 'initial-config-only' })` keeps current
styles on original layers but can retain the initial source data. Use
`captureWorkspaceConfig(app, { mode: 'runtime-scene', dataPolicy: 'inline-live' })`
or `app.exportScene({ dataPolicy: 'inline-live' })` to include current inline data.

Cancelling an unfinished Modify gesture restores the original geometry.
A valid drawing that has reached `drawend` may finish creating its first result
layer after the user switches tools. `clear()` waits for these pending drawing
commits before deleting the results. If an import fails after writing to multiple
targets, every previous write is rolled back where possible. A failed rollback is
reported in an `AggregateError` with the original write error as its cause.

`FeatureReference.featureKey` is an optional, opaque identity within the current
layer data. The OL adapter uses it to find the exact local vector feature even
when it has no business ID. The adapter paints a copy of the selected geometry
in a private vector layer excluded from picking and layer management. Raster
results can still be selected for properties. Their attribute-only results do
not paint a highlight. Layers can implement `MapLayerHandle.canSelectFeature`
to reject obsolete or filtered references. `LayerService` revalidates selection
after layer changes, and the OL adapter clears obsolete references on data replacement.

### Map click picking

OpenLayers sends a single click to `interactions.pickFeatures` with local hits,
the viewport pixel, and the eligible layer IDs in front-to-back order. The
click location uses the map projection and the resolution at the time of the
click. Custom layer types may implement `MapLayerHandle.identify(query)` to
return zero or more `LayerIdentifyHit` values synchronously or asynchronously.
`LayerService` supplies each result's `layerId`. An identify-capable layer
supplies its own candidates for that click, including when it returns an empty
result. Layers without `identify` participate through their native hits.

OpenLayers plugins can call `createOLLayerHandle(context, olLayer, config)` in
their layer type factory and add `handle.identify` before returning the handle.
Removing a custom layer detaches it from the map. Its caller-owned source and
features remain available to other layers and retain their data.
For example, a WMS handler can use the query's coordinate, resolution and
projection to build its feature info request, pass `query.signal` to `fetch`,
and return parsed attributes. A hit may include an ID, `title`, and geometry
type, and can represent a raster value with properties alone.

Identify requests run concurrently and have a two-second deadline for each click.
A newer click, view or layer changes, tool activation, and picker unmount discard
the pending result and abort its signal. Completed coordinate-anchored choices
stay open through a pan. Zoom, rotation, projection and layer changes dismiss them.
Successful queries contribute results
even when other queries fail or time out. A successful empty pick clears selection.
An empty pick with a failed query preserves selection and reports failure to the
picker. With one candidate the Runtime selects directly. With multiple candidates,
the callback registered through `interactions.registerFeaturePicker` receives a
choice state without changing the committed selection. Without that callback,
the Runtime selects the first result. Picker states are transient and excluded
from `AppState` and workspace configuration.

`app.map.addPopupOverlay(element, { coordinate, projection })` attaches a popup
on adapters that support it and returns an idempotent cleanup function. The
projection defaults to the current map projection. OpenLayers uses a native
`Overlay`, keeps the popup inside the viewport, and leaves the camera in place.
The anchor follows panning. The popup is hidden while its anchor is outside the
viewport. Adapters without this capability return `undefined`.

InteractionService.hasTool/canActivateTool support a known basic toolbar without
a new metadata registry. ToolDefinition.mode='action' executes once and never
becomes active; delete-result and clear-results use it. Switching to an action
first deactivates the previous interaction. canActivate controls availability,
undoActiveTool calls the active definition's optional undo callback.

Map snapshots add metersPerPixel (ground resolution at the view center, null when
unsupported). MapAdapter/MapService.onPointerMove emits WGS84 longitude/latitude
or undefined on pointer leave. This local stream is excluded from AppState and
listeners are owned by consumers. Default status uses the 0.28 mm nominal pixel
for scale; OL supplies the projection-specific resolution calculation.

Replacing the native OL View via `useOLMap(app).setView(view)` refreshes the map
snapshot and moves View subscriptions to the replacement. Configure the map
projection during app initialization. Replacing the View with a different
projection updates the snapshot, but the adapter does not reproject existing
vector features or tool results. Geometry writes require the drawing or edit
coordinates, target source, and current View to use equivalent projections.
An incompatible projection rejects the write and cancels active drawing or
editing gestures. Deleting results can still use the target's own projection.
To switch projections for a workspace with loaded
layers or tool results, create a new app with the desired projection.

OL built-ins are `xyz`, `geojson`, `wms`, and `wmts`. Core supplies `GROUP`.
`options` supports opacity.
`style` is a top-level layer field with fillColor, fillOpacity, strokeColor,
strokeOpacity, strokeWidth, lineDash, lineCap and pointRadius. Fill and stroke
opacity range from 0 to 1 and multiply the alpha of the rendered color.

### WMS and WMTS tile layers

`wms` uses a service URL and request parameters in `source.params`. Use a
non-empty `LAYERS` string and scalar values for the other parameters.
`wmts` uses the full GetCapabilities URL in `source.url` and the advertised
layer and tile matrix set identifiers in `source.layer` and `source.matrixSet`.
The browser must be able to fetch the capabilities document. OpenLayers derives
the tile grid, style, format, and tile URLs from that document. The temporary
capabilities data is released when loading completes or fails.

```json
{
  "layers": [
    {
      "id": "roads",
      "type": "wms",
      "source": {
        "url": "https://maps.example.org/wms",
        "params": { "LAYERS": "transport:roads", "FORMAT": "image/png", "TRANSPARENT": true }
      },
      "options": { "opacity": 0.8 }
    },
    {
      "id": "basemap",
      "type": "wmts",
      "source": {
        "url": "https://maps.example.org/wmts?SERVICE=WMTS&REQUEST=GetCapabilities",
        "layer": "basemap",
        "matrixSet": "WebMercatorQuad"
      },
      "zIndex": -1
    }
  ]
}
```

Both types support ordinary layer visibility, ordering, and opacity. For
application-specific behavior such as WMS GetFeatureInfo, register a distinct
type and add `handle.identify` there. This example wraps a source that the
application manages and may share:

```ts
import { createOLLayerHandle } from '@gis-kit/adapter-ol'
import TileLayer from 'ol/layer/Tile.js'
import TileWMS from 'ol/source/TileWMS.js'

const roadsSource = new TileWMS({
  url: 'https://maps.example.org/wms',
  params: { LAYERS: 'transport:roads' },
})

app.use({
  name: 'custom-roads',
  install(runtime, _options, resources) {
    runtime.registerLayerType(
      'roads-overlay',
      {
        create(context, config) {
          return createOLLayerHandle(context, new TileLayer({ source: roadsSource }), config)
        },
      },
      resources
    )
  },
})
```
`options.style` is rejected with a migration message. The `modify-result` tool
edits the selected tool result and recalculates measurements when applicable.
Drawing and editing can snap to existing drawing and measurement results.
The OL adapter renders vertex markers and displays live and saved measurements in
map-anchored overlays. Distance measurements label the start and the accumulated
distance at each following vertex, show the live total at the pointer, and keep
the final total at the last vertex.
Angle measurements label the outside of the arc at the second vertex. Completed
result labels have a remove button and follow their layer's visibility.
Set `--gis-map-measurement-color` on the map target to color drawing and
measurement lines, polygon outlines, vertices, and angle arcs. Polygon fills
use the same color at 16% opacity. The token accepts CSS colors and defaults to
`#3b82f6`. Changing the target or its theme updates previews, edit handles,
and saved tool results. Tool results follow their target layer's filters.
Drawing and measurement tools deactivate
after committing a valid result. `deactivateTool(expectedId?)` can limit
deactivation to the matching active tool.

## Layer style and classification

LayerConfig/LayerUpdate.style sits alongside legend. It is a complete style
replacement; omitted style properties use adapter defaults. LayerInstance.style and
snapshot.layers[].style expose the effective style; the adapter owns its rendering.
MapLayerHandle.getStyle is optional. Unsupported style updates fail explicitly.
Fill opacity is a 0–1 multiplier over the color's alpha. Line dash supports solid,
dashed and dotted. Line caps support round, butt and square. A classification
rule replaces the applicable color and inherits these base style properties.

```ts
await app.layers.update('population', {
  style: { fillColor: '#94a3b8', strokeColor: '#ffffff', strokeWidth: 1 },
  legend: {
    title: 'Population', type: 'interval', field: 'population',
    ranges: [
      { id: 'low', min: 0, max: 100, color: '#dbeafe' },
      { id: 'high', min: 100, max: 200, color: '#60a5fa' },
    ],
  },
})
```

Category rules use legend.field and non-empty items[].values arrays (string, finite
number or boolean, strict typed equality). One item groups one or more matching
values under the same label/color. Duplicates within or across groups are invalid;
1 and "1" remain distinct. Legacy value input normalizes to [value]; supplying both
forms is invalid. Parsed config and runtime legends expose canonical values arrays.
Interval rules use
ranges[] with stable id/min/max/color and optional label/includeMax. They are
left-closed/right-open by default; includeMax explicitly closes an upper boundary.
Ranges must have finite min < max, unique IDs and no overlap, including closed shared
boundaries. Gaps are permitted. Unmatched and null values use the base layer style;
an optional noData color overrides missing properties and null values. The
legend contains only configured rules and its optional noData entry. Use
the base layer style for unmatched values. Rule colors replace strokeColor for
line features and fillColor for polygon/point features; other style fields inherit
the base style. Time filtering composes with classification.

`layer.supportsLegendFilter()` reports whether class filtering is available.
`layer.setLegendFilter(ruleId)` restricts rendering, hit detection and local
search to the chosen category or interval. Pass `undefined` to clear it and read
its current value with `layer.getLegendFilter()`. Rule filtering composes with
the time filter. Removing the selected rule clears its filter.

LayerInstance.getFields() reads current scalar GeoJSON properties through the
optional handle.getFields hook. GeoJSON returns descriptors ordered by field name.
A mixed field includes a frozen `valueTypes` array in string, number, boolean
precedence. The legacy `type` is the first observed type in that precedence.
The editor offers mixed fields for categories and excludes them from new interval
classification. Previously configured rules remain editable.
LayerInstance.getFieldValues(field) delegates to an optional handle capability and
returns frozen, deduplicated scalar values from the currently loaded GeoJSON source,
including values outside the view or time filter and hidden layers. Data updates
refresh candidates on the next read. OpenLayers caches the field list and the
most recently queried field's values until the vector source changes. After a
silent edit through the native API, call `feature.changed()` to publish the change.
Unsupported/empty/disposed layers return [].
LayerInstance.getFieldObservations(field) reads one observation per feature from the
currently loaded source, including duplicates, missing properties and nulls, independent
of visibility and filters. GeoJSON reads return a frozen snapshot. Non-scalar and
non-finite values are represented by a frozen `{ kind: 'invalid' }` marker. The
method returns `undefined` when unsupported or when the layer is not ready, and
`[]` when a supported source is empty. The optional handle hook lives under
`capabilities.attributes`. Observations and candidate arrays stay out of AppState. The OL adapter builds an enum lookup
when rules change rather than scanning every group for each rendered feature.
Fieldless legacy legends remain presentation definitions; single useLayerStyle
category entries derive their color from the base style. Continuous/image legends
retain their presentation behavior. Classification is implemented for category and
interval only. UI applies legend and style together in one version-checked update.

Layers can declare an ordered `legends` array with IDs unique within the layer.
`activeLegendId` selects a scheme. `defaultLegendId` optionally references a
separate, linked, single-item category legend with no field. The layer and
state snapshot expose both IDs. `legend` resolves the selected scheme first
and falls back to the default legend. The default legend describes base styling.

Update `legends`, `activeLegendId` and `defaultLegendId` atomically with
`layer.update` and optional `expectedVersion`. Omitting an ID preserves the
reference if its entry still exists. Deleting the selected scheme or clearing
its ID returns the layer to base styling and displays the default if present.
OpenLayers receives the effective legend when it changes, clears the previous
rule filter on an effective ID change and preserves the time filter.

`layer.getInitialAppearance()` returns the frozen effective style and legend
schemes captured when that instance was created. A version-checked
`layer.update()` can restore its style and schemes together. A layer recreated
from an imported workspace or with a reused ID captures its own baseline.

Legacy `legend` input becomes a default entry when it meets the linked-symbol
requirements and an active entry otherwise. Older lists with an active
selection and exactly one linked-symbol candidate infer the default. Lists
with no prior selection or several candidates retain their previous settings.
Legacy `update({ legend })` targets the effective legend. An omitted ID or one
used by a backup keeps the target ID. Passing `legend: null` removes the
effective entry, leaving other entries available. Use either the legacy field
or the list fields in one config or update.

## Map interaction performance

OL creates default interactions explicitly with onFocusOnly=false. Pointer pan and
wheel zoom work while another control has focus; the map target retains tabindex
for keyboard accessibility. interactions:false still disables all defaults.
OL view-change notifications are coalesced once per animation frame and cancelled
on unsubscribe/disposal; direct OL view writes appear in AppState on the next frame.
Public MapService view setters still refresh snapshots synchronously.

GeoJSON temporal dimensions and geometry/data summaries are cached until Source
change (including feature edits and DataSet replacement), not until map movement.
AppState sanitizes branch values and reuses unchanged deeply frozen branches.
Identity is retained for equal layers/data/interactions/extensions, while revision
and changed map values advance. Mutable adapter/plugin inputs are still compared by
value, so in-place changes are not silently ignored; historical snapshots stay frozen.

## OpenLayers Sector plugin

Install `createOLExtensionsPlugin()` with the OpenLayers adapter to register
`sector-webgl`. Each layer config supplies its own data source and field mapping.
[Sector integration](./sector-webgl-integration.md)

## OpenLayers Grid plugin

`createOLExtensionsPlugin()` registers `grid-webgl` alongside Sector. Install
`createGridWebGLPlugin({ loadTimeoutMs })` with the OpenLayers adapter for a
Grid-only app, or pass `{ grid: false }` to the collection to disable Grid.
`loadTimeoutMs` defaults to 120 seconds and covers Worker aggregation and GPU
preparation during layer creation.

```ts
import type { GridLayerConfig } from '@gis-kit/ol-extensions-plugins'

const layer: GridLayerConfig = {
  id: 'signal-grid',
  type: 'grid-webgl',
  source: { type: 'url', url: './data/measurements.geojson' },
  options: {
    opacity: 0.8,
    grid: { crs: 'EPSG:3857', cellSize: 100, origin: [0, 0] },
    metrics: [{ id: 'meanRsrp', field: 'rsrp', operation: 'avg' }],
  },
}

await app.layers.add(layer)
```

Use an EPSG:3857 map view. Inputs are HTTP(S) URLs or inline GeoJSON Point
FeatureCollections. Cell size is in projection meters. Category and interval
legends can classify `pointCount` and configured metric IDs. The existing
style, selection, attribute, legend filtering and location capabilities apply
to Grid. `strokeWidth` is the total line width in CSS pixels. Visible neighbors
each draw half the shared edge, and an exposed edge draws the full width inside
the cell. Filtering can expose an edge and update the visible outline without
reloading the data. Choose a grid candidate from the feature picker to preserve its opaque
`featureKey` for selection. The key is scoped to the current layer instance
and aggregation.

Change aggregation or its source by replacing the layer configuration.
`app.layers.update()` supports style, legends, visibility, title, order and
opacity. Reference scene export retains the declared source, full grid options,
and committed appearance. Grid reports `inline-source-unavailable` for
`inline-live` export.

[Standalone Grid example and browser verification](../examples/grid-webgl)
