# Basic Vue example

From the repository root, run `pnpm build` and then
`pnpm --filter @gis-kit/example-basic-vue dev`.

The sample fetches the public OpenLayers US States GeoJSON file at runtime.
Replace its URL with a local or organization-managed endpoint for offline use.

Open the **Time picker** next to Search to try complete periods or an exact
range in Asia/Shanghai. The committed range is available in
`app.context.state.snapshot().extensions['vue-ui'].timeSelection`.
Click a legend rule to filter its layer and
click it again to clear the rule. Select a drawing or measurement on the map and
choose **Edit selected result** from the toolbar to drag its vertices.

The Settings popover saves appearance and configured layer edits in this
browser. It can export the current configuration as JSON and import it again.
Open the example with `?workspace=runtime-scene` to use a separate saved
workspace that includes current business layers, view, grouping and order.
The example preflights imported files using a temporary Runtime with the same
plugins, then reloads with the staged configuration. The prior save remains
available until the imported configuration mounts.

The default `src/appConfig.json` loads **小区扇区** from a local sample of 1,464
records at 120 simulated sites around the existing Denver survey station.
Use the layer's Locate button to view the sectors alongside the survey layers.
All rings share a 60° aperture.
Click a sector to select a record from the Runtime picker and show its properties
and highlight. The example restores browser-local workspace configurations on
startup. Use a fresh browser workspace to see the new default layer if an older
saved configuration omits it.
See the [sector integration plan](../../doc/sector-webgl-integration.md).

The sample registers Sector through `@gis-kit/ol-extensions-plugins`. Its startup migration handles saved Sector URLs, field mappings, and historical numeric legend IDs. The legend editor can generate frequency categories from the loaded records.

## Grid and Sector demo

Open the Vite URL with `?demo=grid&workspace=runtime-scene`. The demo starts in
Denver and uses the local sector fixture for both layers. Use the Grid layer's
Locate button, open its style editor, switch between average frequency and point
count, or select a cell where the grid and sectors overlap. This demo uses a
separate browser storage key.

Run the production browser check after building this example.

```powershell
node examples/basic-vue/test/grid-browser.mjs
```
