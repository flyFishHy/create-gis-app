import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { serveGridDist, withChrome } from '../../grid-webgl/test/chromium.mjs';

const { values } = parseArgs({
  options: { chrome: { type: 'string' }, screenshot: { type: 'string' } },
});
const dist = new URL('../dist/', import.meta.url);
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.geojson': 'application/geo+json',
};
const requests = [];
const service = await serveGridDist(async (url, _request, response) => {
  const name = url.pathname.slice(1);
  if (!/^(index\.html|(?:assets|data)\/[\w.-]+)$/.test(name)) return false;
  const data = await readFile(new URL(name, dist));
  requests.push(name);
  response.writeHead(200, { 'Content-Type': types[name.slice(name.lastIndexOf('.'))] });
  response.end(data);
  return true;
});

async function waitFor(client, expression) {
  for (let attempt = 0; attempt < 90; attempt++) {
    const result = await client.evaluate(expression);
    if (result) return result;
    await delay(100);
  }
  const screen = await client.evaluate('document.body.innerText.slice(-1000)');
  throw new Error(
    'UI did not reach ' + expression + '. ' + client.exceptions.join('\n') + '\n' + screen
  );
}

async function gridPage(client) {
  await waitFor(client, 'Boolean(document.querySelector("[id$=-row-radio-grid]"))');
  await client.evaluate(
    'window.gridProbe = document.querySelector("#app").__vue_app__._props.runtime; true'
  );
  return client.evaluate('gridProbe.layers.get("radio-grid").getFields()');
}

async function verifyDataset(client) {
  const fields = await gridPage(client);
  assert.deepEqual(
    fields.map(({ name }) => name),
    ['pointCount', 'meanRsrp', 'minRsrp', 'meanSinr', 'meanDownlinkMbps']
  );
  assert.equal(await client.evaluate('gridProbe.layers.get("radio-grid").activeLegendId'), 'rsrp');
  const observations = await client.evaluate(
    '(() => {const layer=gridProbe.layers.get("radio-grid"), counts=layer.getFieldObservations("pointCount"), rsrp=layer.getFieldObservations("meanRsrp");return {samples:counts.reduce((a,b)=>a+b,0),cells:counts.length,rsrpMin:Math.min(...rsrp),rsrpMax:Math.max(...rsrp)};})()'
  );
  assert.equal(observations.samples, 5052);
  assert.equal(observations.cells, 422);
  assert.ok(observations.rsrpMax - observations.rsrpMin >= 20);
  assert.equal(await client.evaluate('gridProbe.layers.get("radio-sectors").visible'), false);
  if (values.screenshot) {
    await waitFor(client, 'Boolean(document.querySelector("canvas.ol-layer"))');
    const shot = await client.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(values.screenshot, shot.data, 'base64');
  }
  return { fields, observations };
}

async function verifyControls(client) {
  const dataset = await verifyDataset(client);
  const kinds = await client.evaluate('gridProbe.layers.list().map(layer => layer.type)');
  for (const type of ['grid-webgl', 'sector-webgl', 'geojson']) assert.ok(kinds.includes(type));
  await client.evaluate(
    'document.querySelector("[id$=-row-radio-grid] .gis-ui-layer-visibility").click()'
  );
  assert.equal(await client.evaluate('gridProbe.layers.get("radio-grid").visible'), false);
  await client.evaluate(
    'document.querySelector("[id$=-row-radio-grid] .gis-ui-layer-visibility").click()'
  );
  await client.evaluate(
    'document.querySelector("[id$=-row-radio-grid] .gis-ui-layer-locate").click()'
  );
  await client.evaluate(
    'document.querySelector("[id$=-row-radio-grid] .gis-ui-layer-style-entry").click()'
  );
  await waitFor(client, 'Boolean(document.querySelector(".gis-ui-layer-style-dialog"))');
  await client.evaluate(
    '(() => { const form=document.querySelector(".gis-ui-layer-style-dialog form");const color=form.elements.namedItem("fillColor");color.value="#dc2626";color.dispatchEvent(new Event("input",{bubbles:true}));form.requestSubmit(); })()'
  );
  await waitFor(client, 'gridProbe.layers.get("radio-grid").style.fillColor === "#dc2626"');
  await client.evaluate(
    'gridProbe.layers.update("radio-grid",{activeLegendId:"density",options:{opacity:.63}})'
  );
  const density = await waitFor(
    client,
    '[...document.querySelectorAll("button.gis-ui-legend-rule")].some(el => el.textContent.includes("13 及以上"))'
  );
  assert.ok(density);
  await client.evaluate(
    '[...document.querySelectorAll("button.gis-ui-legend-rule")].find(el => el.textContent.includes("13 及以上")).click()'
  );
  assert.equal(
    await client.evaluate('gridProbe.layers.get("radio-grid").getLegendFilter()'),
    'many'
  );
  await client.evaluate(
    '[...document.querySelectorAll("button.gis-ui-legend-rule")].find(el => el.textContent.includes("13 及以上")).click()'
  );
  assert.equal(
    await client.evaluate('gridProbe.layers.get("radio-grid").getLegendFilter()'),
    undefined
  );
  await client.evaluate(
    '[...document.querySelectorAll(".gis-ui-legend-card-actions button")].find(button => button.ariaLabel === "重置 路测覆盖网格").click()'
  );
  await waitFor(
    client,
    'gridProbe.layers.get("radio-grid").style.fillColor === "#0e7490" && gridProbe.layers.get("radio-grid").activeLegendId === "rsrp"'
  );
  await client.evaluate('gridProbe.layers.update("radio-grid",{activeLegendId:"density"})');
  return {
    ...dataset,
    kinds,
    visibility: true,
    styleEdited: true,
    ruleFilter: true,
    reset: true,
  };
}

async function applicationPick(client) {
  await client.evaluate(
    'document.querySelector("[id$=-row-radio-sectors] .gis-ui-layer-visibility").click()'
  );
  const point = await client.evaluate(
    '(() => { const map=gridProbe.map.getAdapter().getMap(), view=map.getView(); view.cancelAnimations(); const r=6378137,rad=Math.PI/180; const center=[r*(-105.006475)*rad+10,r*Math.asinh(Math.tan(39.728263*rad))+40]; view.setCenter(center); view.setZoom(17); map.renderSync(); const [x,y]=map.getPixelFromCoordinate(center),box=map.getViewport().getBoundingClientRect(); return {x:box.x+x,y:box.y+y}; })()'
  );
  await client.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    button: 'left',
    clickCount: 1,
    ...point,
  });
  await client.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    button: 'left',
    clickCount: 1,
    ...point,
  });
  const groups = await waitFor(
    client,
    '(() => {const groups=[...document.querySelectorAll(".gis-ui-feature-picker-group,.gis-ui-feature-picker-choice small")].map(x=>x.textContent);return groups.includes("路测覆盖网格")&&groups.includes("小区扇区") ? groups : null;})()'
  );
  await client.evaluate(
    '[...document.querySelectorAll(".gis-ui-feature-picker-choice")].find(el => el.textContent.includes("路测覆盖网格")).click()'
  );
  const selected = await waitFor(
    client,
    'gridProbe.interactions.getSelection()?.layerId === "radio-grid" && gridProbe.interactions.getSelection()'
  );
  assert.equal(selected.geometryType, 'Polygon');
  assert.ok(selected.properties.pointCount > 0);
  assert.ok(selected.properties.meanRsrp < 0);
  assert.ok(Number.isFinite(selected.properties.meanSinr));
  const properties = await waitFor(
    client,
    'document.querySelector(".gis-properties")?.innerText.includes("meanRsrp") && document.querySelector(".gis-properties").innerText'
  );
  return { groups, selected, properties };
}

async function uploadWorkspace(client, config) {
  const inject = JSON.stringify(JSON.stringify(config));
  await client.evaluate(
    '(() => {const input=document.querySelector("input[type=file]"),transfer=new DataTransfer(); transfer.items.add(new File([' +
      inject +
      '],"grid.json",{type:"application/json"}));input.files=transfer.files;input.dispatchEvent(new Event("change",{bubbles:true}));return true;})()'
  );
}

async function restoreWorkspace(client) {
  const { portable, exportMs } = await client.evaluate(
    '(() => {const start=performance.now(),portable=gridProbe.exportScene({baseUrl:document.baseURI});return {portable,exportMs:performance.now()-start};})()'
  );
  const grid = portable.layers.find(({ id }) => id === 'radio-grid');
  assert.equal(grid.options.opacity, 0.63);
  assert.equal(grid.options.grid.cellSize, 100);
  assert.equal(grid.options.metrics.length, 4);
  assert.equal(grid.activeLegendId, 'density');
  assert.ok(grid.source.url.endsWith('/data/denver-drive-test.geojson'));
  const unsupported = await client.evaluate(
    '(() => {try {gridProbe.exportScene({dataPolicy:"inline-live"});return "";} catch(e){return String(e.message)}})()'
  );
  assert.match(unsupported, /live source/i);
  await client.evaluate(
    'document.querySelector(".gis-ui-appearance-trigger, button[aria-label=设置]").click()'
  );
  await waitFor(client, 'Boolean(document.querySelector("input[type=file]"))');
  const candidate = structuredClone(portable);
  candidate.layers.find(({ id }) => id === 'radio-grid').title = '网格配置恢复';
  candidate.layers.find(({ id }) => id === 'radio-grid').options.opacity = 0.55;
  const invalid = structuredClone(candidate);
  invalid.layers.find(({ id }) => id === 'radio-grid').options.grid.cellSize = 0;
  await uploadWorkspace(client, invalid);
  await waitFor(
    client,
    '[...document.querySelectorAll("p[role=alert]")].some(el=>el.textContent.includes("无法导入"))'
  );
  assert.equal(await client.evaluate('gridProbe.layers.get("radio-grid").title'), '路测覆盖网格');
  const start = performance.now();
  await uploadWorkspace(client, candidate);
  await waitFor(client, 'document.body.innerText.includes("网格配置恢复")');
  await gridPage(client);
  const restored = await client.evaluate(
    'gridProbe.exportScene().layers.find(({id})=>id==="radio-grid")'
  );
  assert.equal(restored.title, '网格配置恢复');
  assert.equal(restored.options.opacity, 0.55);
  assert.equal(restored.activeLegendId, 'density');
  return {
    source: grid.source,
    exportMs,
    importAndMountMs: performance.now() - start,
    rejectedInvalidImport: true,
    restored: { title: restored.title, options: restored.options, legend: restored.activeLegendId },
  };
}

try {
  await withChrome(
    service.origin + '/index.html?workspace=runtime-scene',
    values,
    async (client) => {
      const controls = await verifyControls(client);
      const pick = await applicationPick(client);
      const workspace = await restoreWorkspace(client);
      assert.ok(requests.some((name) => /grid\.worker-.*\.js$/.test(name)));
      assert.ok(requests.some((name) => /sector\.worker-.*\.js$/.test(name)));
      assert.ok(requests.includes('data/denver-drive-test.geojson'));
      assert.deepEqual(client.exceptions, []);
      console.log(
        JSON.stringify(
          { browser: await client.send('Browser.getVersion'), controls, pick, workspace, requests },
          null,
          2
        )
      );
    }
  );
} finally {
  service.close();
}
