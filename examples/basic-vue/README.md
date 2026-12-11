# Basic Vue example

From the repository root, run:

```powershell
pnpm --filter @gis-kit/example-basic-vue... build
pnpm --filter @gis-kit/example-basic-vue dev
```

Open the Vite URL for the Denver drive-test dashboard. It loads its Grid and
Sector datasets locally. Add `?demo=overview` to open the US overview, which
fetches the public OpenLayers US States GeoJSON file.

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

The base `src/appConfig.json` loads **小区扇区** from a local sample of 1,464
records at 120 simulated sites around the existing Denver survey station.
Use the layer's Locate button to view the sectors alongside the survey layers.
All rings share a 60° aperture.
Click a sector to select a record from the Runtime picker and show its properties
and highlight. The example restores browser-local workspace configurations on
startup. Use a fresh browser workspace to see the new default layer if an older
saved configuration omits it.
See the [sector integration plan](../../doc/sector-webgl-integration.md).

The sample registers Sector through `@gis-kit/ol-extensions-plugins`. Its startup migration handles saved Sector URLs, field mappings, and historical numeric legend IDs. The legend editor can generate frequency categories from the loaded records.

## Denver drive-test demo

The default workspace displays **路测覆盖网格** around Denver. Turn on **小区扇区**
in the layer list to overlay the simulated antennas.
The official OpenLayers extensions plugin registers both layers. A Worker
loads `denver-drive-test.geojson` and aggregates 100 m cells in EPSG:3857.
The initial coloring shows average RSRP. Switch the legend to SINR, downlink
rate, or sample count. Select a cell to see sample count, mean and minimum
RSRP, mean SINR, and mean downlink rate in Properties.

The fixture contains 5,052 synthetic readings along 12 approximate driving
routes. Repeated trips capture direction and traffic variation. The model uses
the example's simulated tower locations, distance loss, a low-signal pocket,
congestion, and occasional missing throughput readings. All readings are
simulated. The fixture is reproducible from the repository root.

```powershell
node examples/basic-vue/scripts/generate-drive-test.mjs
```

The Denver workspace and US overview use separate browser storage keys.
`?demo=grid` still opens the Denver workspace.

Run the production browser check after building this example.

```powershell
node examples/basic-vue/test/grid-browser.mjs
```
