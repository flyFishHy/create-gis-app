import console from 'node:console';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import process from 'node:process';
import { createServer, normalizePath } from 'vite';

const require = createRequire(import.meta.url);
function playwright() {
  try {
    return require('playwright');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') {
      throw error;
    }
    const modules = resolve(
      homedir(),
      '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'
    );
    return require(resolve(modules, 'playwright'));
  }
}

function aliases() {
  const names = {
    'gis-core': 'core',
    'adapter-ol': 'adapter-ol',
    'ui-vue': 'ui-vue',
    'ol-extensions': 'ol-extensions',
    'ol-extensions-plugins': 'ol-extensions-plugins',
    thematic: 'geojson-style-kit',
    'spatial-analysis': 'spatial-analysis',
  };
  const alias = {
    'ol/ol.css': normalizePath(resolve('packages/adapter-ol/node_modules/ol/ol.css')),
    '@gis-kit/ui-vue/style.css': normalizePath(resolve('packages/ui-vue/dist/style.css')),
    '@gis-kit/spatial-analysis/worker': normalizePath(
      resolve('packages/spatial-analysis/dist/worker/index.js')
    ),
  };
  for (const [name, folder] of Object.entries(names)) {
    alias['@gis-kit/' + name] = normalizePath(resolve('packages', folder, 'dist/index.js'));
  }
  return alias;
}

function hasMagentaStroke(page) {
  return page.evaluate(() => {
    const { map } = globalThis.scene;
    map.renderSync();
    return [...map.getViewport().querySelectorAll('canvas')].some((canvas) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return false;
      }
      const pixels = ctx.getImageData(canvas.width / 2 - 48, canvas.height / 2 - 48, 96, 96).data;
      for (let index = 0; index < pixels.length; index += 4) {
        if (
          pixels[index] > 220 &&
          pixels[index + 1] < 25 &&
          pixels[index + 2] > 220 &&
          pixels[index + 3] > 220
        ) {
          return true;
        }
      }
      return false;
    });
  });
}

async function verifyMaterial(settings, name, material) {
  await settings.getByRole('button', { name, exact: true }).click();
  await settings.locator('.cp-trigger').click();
  const picker = settings.locator('.cp');
  const metrics = await picker.evaluate((panel) => {
    const style = globalThis.getComputedStyle(panel);
    const box = panel.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      visible:
        box.left >= 0 &&
        box.top >= 0 &&
        box.right <= globalThis.innerWidth &&
        box.bottom <= globalThis.innerHeight,
      overflow: panel.scrollWidth > panel.clientWidth,
      filter: style.backdropFilter,
      gradient: style.backgroundImage,
      ink: style.color,
      panelInk: globalThis.getComputedStyle(panel.closest('.gis-ui-appearance')).color,
    };
  });
  assert.equal(metrics.width, 220);
  assert.ok(metrics.height >= 200 && metrics.height <= 275, JSON.stringify(metrics));
  assert.ok(metrics.visible && !metrics.overflow);
  assert.equal(metrics.ink, metrics.panelInk);
  assert.equal(metrics.filter === 'none', material === 'solid');
  assert.equal(metrics.gradient.includes('linear-gradient'), material === 'liquid');
  assert.equal(await picker.getByRole('button', { name: /^(确定|取消)$/ }).count(), 0);
  await settings.locator('.cp-trigger').click();
}

async function colorPicker(page) {
  const settings = page.locator('.gis-ui-appearance');
  await page.locator('.gis-ui-appearance-trigger').click();
  assert.equal(await settings.getByText('背景不透明度').count(), 1);
  assert.equal(await page.locator('input[type=color]').count(), 0);
  const trigger = settings.locator('.cp-trigger');
  const picker = settings.locator('.cp');
  await verifyMaterial(settings, '磨砂玻璃', 'frosted');
  const background = settings.getByRole('slider', { name: '背景不透明度' });
  await background.fill('64');
  assert.equal(await background.getAttribute('aria-valuetext'), '64%');
  assert.equal(
    await settings.evaluate((node) =>
      globalThis.getComputedStyle(node).getPropertyValue('--gis-ui-glass-opacity').trim()
    ),
    '64%'
  );
  await verifyMaterial(settings, '液态玻璃', 'liquid');
  assert.equal(await background.inputValue(), '64');
  await settings.getByRole('button', { name: '深色', exact: true }).click();
  await verifyMaterial(settings, '实际颜色', 'solid');
  assert.equal(await background.inputValue(), '94');
  await settings.getByRole('button', { name: '浅色', exact: true }).click();
  const original = await trigger.innerText();
  await trigger.click();
  const sv = await picker.locator('.cp-sv').boundingBox();
  assert.equal(sv.height, 91);
  await page.mouse.move(sv.x + 120, sv.y + 80);
  await page.mouse.down();
  const first = await trigger.innerText();
  assert.notEqual(first, original);
  await page.mouse.move(sv.x + 50, sv.y + 40, { steps: 5 });
  await page.mouse.up();
  assert.notEqual(await trigger.innerText(), first);
  assert.ok(await picker.isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await picker.count(), 0);
  assert.equal(await trigger.innerText(), original);
  await trigger.click();
  await picker.locator('.cp-presets button[title="#10B981"]').click();
  assert.equal(await picker.getByLabel('HEX').inputValue(), '#10B981');
  assert.equal(await trigger.innerText(), '#10b981');
  await picker.locator('.cp-alpha').fill('60');
  assert.equal(await picker.getByRole('spinbutton').inputValue(), '60');
  assert.equal(await trigger.innerText(), '#10b98199');
  await settings.locator('.gis-ui-appearance-heading h2').click();
  assert.equal(await picker.count(), 0);
  assert.equal(await trigger.innerText(), '#10b98199');
  await trigger.click();
  assert.equal(await picker.locator('.cp-alpha').inputValue(), '60');
  await picker.getByRole('spinbutton').fill('100');
  assert.equal(await trigger.innerText(), '#10b981');
  await trigger.click();
  await settings.locator('[popovertargetaction=hide]').click();
}

async function layerOpacity(page) {
  const toggle = page.getByRole('button', { name: '图层配置 Roads', exact: true });
  await toggle.click();
  const slider = page.getByRole('slider', { name: '不透明度 Roads', exact: true });
  const initial = await slider.inputValue();
  await slider.fill('37');
  await page.waitForFunction(() => globalThis.scene.app.layers.getOpacity('roads') === 0.37);
  assert.equal(await slider.getAttribute('aria-valuetext'), '37%');
  await toggle.click();
  await toggle.click();
  assert.equal(await slider.inputValue(), '37');
  await slider.fill(initial);
  await page.waitForFunction(
    (value) => globalThis.scene.app.layers.getOpacity('roads') === Number(value) / 100,
    initial
  );
  await toggle.click();
}

async function dialog(page) {
  assert.equal(await hasMagentaStroke(page), false);
  const edit = page.getByRole('button', { name: '样式设置 Roads', exact: true });
  const tab = page.getByRole('button', { name: '高亮样式', exact: true });
  const submit = page.locator('dialog button[type=submit]');
  await edit.click();
  const base = page.locator('dialog .gis-ui-layer-base-style');
  assert.equal(await base.locator('.cp-trigger').count(), 2);
  assert.equal(await base.locator('input[type=range]').count(), 0);
  await base.locator('.cp-trigger').first().click();
  await page.locator('dialog .cp input[aria-label=HEX]').fill('#xyz');
  assert.equal(
    await page.locator('dialog .cp input[aria-label=HEX]').getAttribute('aria-invalid'),
    'true'
  );
  assert.equal(await page.locator('dialog .cp-actions').count(), 0);
  assert.equal((await page.locator('dialog .cp').boundingBox()).width, 220);
  await page.keyboard.press('Escape');
  await tab.click();
  await page.locator('.gis-ui-highlight .cp-trigger').click();
  const picker = page.locator('dialog .cp');
  assert.equal(await picker.locator('input[type=range]').count(), 2);
  await picker.getByLabel('HEX').fill('#ff00ff');
  assert.equal(await picker.locator('.cp-actions').count(), 0);
  assert.equal(await page.locator('.gis-ui-highlight .cp-value').innerText(), '#ff00ff');
  await picker.locator('.cp-alpha').fill('95');
  assert.equal(await page.locator('.gis-ui-highlight .cp-value').innerText(), '#ff00fff2');
  await page.locator('input[name=highlightWidth]').fill('6');
  await submit.click();
  await page.locator('.gis-ui-layer-style-dialog').waitFor({ state: 'detached' });
  assert.equal(await hasMagentaStroke(page), true);
  assert.deepEqual(await page.evaluate(() => globalThis.scene.saved()), {
    strokeColor: '#ff00fff2',
    strokeWidth: 6,
  });
  assert.equal(
    await page.evaluate(() => globalThis.scene.app.interactions.getSelection()?.id),
    'point'
  );
  await edit.click();
  await tab.click();
  await page.locator('.gis-ui-highlight .cp-trigger').click();
  assert.equal(await picker.locator('.cp-alpha').inputValue(), '95');
  await page.keyboard.press('Escape');
  await page.locator('.gis-ui-highlight > button').click();
  await submit.click();
  await page.locator('.gis-ui-layer-style-dialog').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => globalThis.scene.saved()), null);
  assert.equal(await hasMagentaStroke(page), false);
}

async function verify(page, tests) {
  await page.evaluate(async () => {
    const fixture = await import('/scripts/layer-highlight-fixture.mjs');
    globalThis.scene = await fixture.setup();
    globalThis.probe = fixture.probe;
  });
  await colorPicker(page);
  tests.push({ id: 'color-picker', status: 'passed' });
  await layerOpacity(page);
  tests.push({ id: 'layer-opacity', status: 'passed' });
  await dialog(page);
  tests.push({ id: 'vector-dialog', status: 'passed' });
  for (const id of ['grid', 'sector']) {
    const result = await page.evaluate((key) => globalThis.probe(globalThis.scene, key), id);
    console.error(id, result);
    assert.equal(result.selected, id);
    assert.equal(result.before, 0);
    assert.ok(result.thin > 0 && result.thick > result.thin);
    if (id === 'sector') {
      assert.equal(result.thinEdge, 0);
    }
    assert.ok(result.edge > 0);
    assert.equal(result.cleared, 0);
    assert.deepEqual(result.calls, []);
    tests.push({ id: id + '-highlight', status: 'passed', result });
  }
  await page.evaluate(() => globalThis.scene.app.dispose());
}

async function run(tests) {
  const server = await createServer({
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    resolve: { alias: aliases() },
    optimizeDeps: { entries: ['scripts/layer-highlight-fixture.mjs'] },
  });
  let browser;
  try {
    server.middlewares.use('/highlight.html', (_request, response) => {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(
        '<!doctype html><link rel="icon" href="data:,"><style>body{margin:0}main{height:100vh;width:100vw}</style><main></main>'
      );
    });
    await server.listen();
    browser = await playwright().chromium.launch({
      channel: 'chrome',
      args: ['--enable-unsafe-swiftshader'],
    });
    const page = await browser.newPage({
      viewport: { width: 1280, height: 850 },
      deviceScaleFactor: 2,
    });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (entry) => {
      if (entry.type() === 'error') {
        errors.push(entry.text());
      }
    });
    try {
      await page.goto(server.resolvedUrls.local[0] + 'highlight.html');
      await verify(page, tests);
      assert.deepEqual(errors, []);
    } finally {
      if (errors.length) {
        console.error(errors.slice(0, 5));
      }
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}

const tests = [];
try {
  await run(tests);
  console.log(JSON.stringify({ success: true, tests }));
} catch (error) {
  console.error(error);
  console.log(JSON.stringify({ success: false, tests }));
  process.exitCode = 1;
}
