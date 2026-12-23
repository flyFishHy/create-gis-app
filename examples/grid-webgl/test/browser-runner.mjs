import process from 'node:process';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { gridFixtureRoute } from './fixture-route.mjs';
import { parseArgs } from 'node:util';
import { awaitBrowser, serveGridDist, withChrome } from './chromium.mjs';

const { values } = parseArgs({
  options: {
    chrome: { type: 'string' },
    serve: { type: 'boolean' },
    port: { type: 'string', default: '4181' },
    screenshot: { type: 'string' },
    'stroke-shot': { type: 'string' },
    'stroke-only': { type: 'boolean' },
  },
});
let received;
const fixture = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { val: 3 } },
  ],
});
const service = await serveGridDist(
  (url, request, response) => {
    if (url.pathname === '/preview/grid-fixture.geojson') {
      response.writeHead(200, { 'Content-Type': 'application/geo+json' }).end(fixture);
      return true;
    }
    if (url.pathname === '/preview/held.geojson') {
      received?.();
      return true;
    }
    return gridFixtureRoute(url, request, response);
  },
  values.serve ? Number(values.port) : 0
);
async function verifyCancellation(client) {
  const entered = new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Native Worker did not fetch the held URL')),
      5000
    );
    received = () => {
      clearTimeout(timeout);
      resolve();
    };
  });
  await client.evaluate('startGridCancellation()');
  await entered;
  const trace = await client.evaluate('finishGridCancellation()');
  return { observedRequest: true, ...trace };
}
async function awaitDemo(client) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await client.evaluate("document.body?.dataset.gridReady === 'true'")) return;
    await delay(100);
  }
  throw new Error('Demo controls did not initialize');
}

async function exerciseDemo(client, size, mode) {
  const params = JSON.stringify({ size, mode });
  return client.evaluate(`new Promise((resolve,reject)=>{
    const {size,mode}=${params};
    const form=document.querySelector('#load');
    form.elements.namedItem('size').value=String(size);
    form.elements.namedItem('mode').value=mode;
    form.elements.namedItem('distribution').value='unique';
    const status=document.querySelector('#status');
    const timer=setTimeout(()=>{ observer.disconnect();reject(new Error(status.textContent)); },30000);
    const observer=new MutationObserver(()=>{
      if(!status.textContent.startsWith('聚合完成')) return;
      clearTimeout(timer);
      observer.disconnect();
      const timings=JSON.parse(document.querySelector('#timing').textContent);
      if(timings.cells!==size||timings.drawCalls<1||timings.geometryBytes!==size*32) {
        reject(new Error('Demo did not draw every unique cell'));
      } else resolve({size,mode,...timings});
    });
    observer.observe(status,{childList:true});
    form.requestSubmit();
  })`);
}

async function verifyDemo() {
  return withChrome(service.origin + '/preview/index.html', values, async (client) => {
    await awaitDemo(client);
    const reports = [];
    for (const [size, mode] of [
      [10000, 'url'],
      [100000, 'result'],
      [500000, 'packed'],
    ]) {
      reports.push(await exerciseDemo(client, size, mode));
    }
    if (client.exceptions.length) throw new Error(client.exceptions.join('\n'));
    if (values.screenshot) {
      const shot = await client.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(values.screenshot, shot.data, 'base64');
    }
    return reports;
  });
}
async function captureStroke(client, file) {
  const { png, rows } = await client.evaluate('verifyExtendedStroke(true)');
  await writeFile(file, png.split(',')[1], 'base64');
  console.log(JSON.stringify({ alignment: rows }));
}

async function verification() {
  const report = await withChrome(
    service.origin + '/preview/renderer.html',
    values,
    async (client) => {
      await awaitBrowser(client, 'verifyGridRenderer');
      await awaitBrowser(client, 'verifyGridLayer');
      const browser = await client.send('Browser.getVersion');
      await awaitBrowser(client, 'measureGridStroke');
      const stroke = await client.evaluate('measureGridStroke()');
      const failedStroke = stroke.samples.some(({ pass }) => !pass);
      if (values['stroke-shot']) await captureStroke(client, values['stroke-shot']);
      const strokeDetails = failedStroke ? null : await client.evaluate('verifyExtendedStroke()');
      if (values['stroke-only'] || failedStroke) {
        process.stdout.write(JSON.stringify({ browser, stroke, strokeDetails }, null, 2) + '\n');
        if (failedStroke) process.exitCode = 1;
        return undefined;
      }
      const renderer = await client.evaluate('verifyGridRenderer()');
      const staging = await client.evaluate('verifyStagedDispose()');
      const layer = await client.evaluate('verifyGridLayer()');
      const cancellation = await verifyCancellation(client);
      if (client.exceptions.length) throw new Error(client.exceptions.join('\n'));
      return { browser, stroke, strokeDetails, renderer, staging, layer, cancellation };
    }
  );
  if (!report) return;

  const demo = await verifyDemo();
  const thematic = await withChrome(
    service.origin + '/preview/benchmark.html',
    values,
    async (client) => {
      await awaitBrowser(client, 'runGridThematic');
      return client.evaluate('runGridThematic()');
    }
  );
  const resources = await withChrome(
    service.origin + '/preview/benchmark.html',
    values,
    async (client) => {
      await awaitBrowser(client, 'runGridResourceCycles');
      return client.evaluate('runGridResourceCycles()');
    }
  );
  process.stdout.write(JSON.stringify({ ...report, demo, thematic, resources }, null, 2) + '\n');
}
if (values.serve) {
  console.log(service.origin + '/preview/index.html');
} else {
  try {
    await verification();
  } finally {
    service.close();
  }
}
