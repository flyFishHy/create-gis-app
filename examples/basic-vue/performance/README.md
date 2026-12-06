# Phase 1 performance fixture

Run these commands from the repository root with workspace dependencies installed.

```powershell
node examples/basic-vue/performance/run.mjs --build
node examples/basic-vue/performance/run.mjs --label=my-baseline
```

Open `http://127.0.0.1:4194/`, select a benchmark and click **Run**. The preview saves raw samples under `.workflow/runs/003-performance-finish/dist/`. Use a new `--label` for each repeated suite because the server preserves existing samples. `--after` selects port 4196 and `--experiment` selects 4195. Build again after changing source before collecting a new sample. Build output lives under this fixture's `dist/`.

Workspace uses Core and Vue UI with a controlled adapter. It measures 100 committed layer edits and asserts the saved title. The thematic suites use the actual OpenLayers GeoJSON or Sector observation API, the shared thematic algorithm, and a Vite module Worker. The transferable buffer suite only uses numeric interval scenarios. OpenLayers view samples a deterministic series of pans and zooms on a real map without external tiles. Interactive OpenLayers records ten seconds of actual input per layer/legend combination. Drag and zoom when each recording message appears.

To run the controlled Core snapshot matrix separately without browser rendering, use the following command. It writes one JSONL record per completed layer/legend combination.

```powershell
node examples/basic-vue/performance/run.mjs --snapshot-node --label=my-core-baseline
```

Run one browser suite at a time and keep environment settings equal for before and after. The interactive 500-layer pressure case can be repeated separately if a drag or scroll is missed during the full matrix. The fixtures exercise synthetic data, use no external map service, and do not run in the default test suite. The preview only listens on loopback.
