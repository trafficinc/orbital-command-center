import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';

const url = process.env.APP_URL || 'http://127.0.0.1:8000', origin = new URL(url).origin;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ executablePath, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('artifacts', { recursive: true });
async function settings(page) { await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click(); }
async function close(page) { await page.getByRole('button', { name: 'Close dialog', exact: true }).click(); }
async function region(page, value) {
  await settings(page); await page.getByLabel('View map region').selectOption(value);
  await page.evaluate(() => { window.labelCamera = { position: '', since: performance.now() }; });
  await page.waitForFunction(() => {
    const stage = document.querySelector('.globe-stage'), check = window.labelCamera;
    const position = JSON.parse(stage.dataset.cameraPosition).map(value => value.toFixed(4)).join(',');
    if (position !== check.position) { check.position = position; check.since = performance.now(); }
    return Number(stage.dataset.cameraRadius) < 1.3 && performance.now() - check.since > 500 && stage.dataset.offlineMapReady === 'true';
  });
}
async function pixels(page) {
  return page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2'), bytes = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    let hash = 0, lit = 0;
    for (let i = 0; i < bytes.length; i += 16) {
      hash = (hash * 31 + bytes[i] + bytes[i + 1] * 3 + bytes[i + 2] * 7) | 0;
      if (bytes[i] + bytes[i + 1] + bytes[i + 2] > 40) lit++;
    }
    return { hash, lit };
  });
}
async function contextFor(viewport, preferences = {}) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(preferences => {
    if (localStorage.getItem('country-labels-fixture')) return;
    localStorage.setItem('country-labels-fixture', '1');
    localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: false, trail: false, quality: 'balanced', ...preferences }));
    localStorage.setItem('orbital-display-budget', '100');
  }, preferences);
  return context;
}
try {
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    const context = await contextFor(viewport), page = await context.newPage(), external = [], errors = [], geography = [];
    await context.route('**/*', route => {
      const address = route.request().url();
      if (new URL(address).origin !== origin) { external.push(address); return route.abort(); }
      if (/earth-(borders|coastlines)\.geojson/.test(address)) geography.push(address);
      return route.continue();
    });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /THREE|Shader|WebGL|GL_INVALID/.test(message.text())) errors.push(message.text()); });
    await page.goto(url); await page.waitForSelector('.globe-stage[data-assets-loaded="true"]');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    await settings(page); await page.getByLabel('Country names', { exact: true }).check(); await close(page);
    await page.waitForSelector('.globe-stage[data-country-labels-loaded="true"]');
    assert.equal(geography.length, 0, 'Names do not load border or coastline geometry');
    for (const [view, expected] of [['us', 'United States'], ['canada', 'Canada'], ['europe', 'Germany']]) {
      await region(page, view);
      await page.locator('.globe-country-label:not([hidden])').filter({ hasText: expected }).waitFor();
      const boxes = await page.locator('.globe-country-label:not([hidden])').evaluateAll(elements => elements.map(element => {
        const rect = element.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }));
      assert(boxes.length > 0 && boxes.length <= (viewport.width < 600 ? 10 : 24));
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        assert(!(a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y), 'Country labels never overlap');
      }
      await page.screenshot({ path: `artifacts/country-labels-${view}-${viewport.width}.png` });
    }
    await settings(page); await page.getByLabel('Country borders', { exact: true }).check(); await close(page);
    await page.waitForSelector('.globe-stage[data-country-borders-visible="true"][data-coastlines-visible="false"]');
    await settings(page); await page.getByLabel('Country names', { exact: true }).uncheck(); await close(page);
    await page.waitForSelector('.globe-stage[data-country-label-count="0"][data-country-borders-visible="true"]');
    await settings(page); await page.getByLabel('Country names', { exact: true }).check();
    await page.getByLabel('Coastlines', { exact: true }).check(); await page.getByLabel('City names', { exact: true }).check();
    await page.getByLabel('Map contrast', { exact: true }).fill('0'); await close(page);
    await page.waitForSelector('.globe-stage[data-map-contrast="0"][data-coastlines-visible="true"]');
    await page.waitForTimeout(300); const original = await pixels(page);
    await settings(page); await page.getByLabel('Map contrast', { exact: true }).fill('100'); await close(page);
    await page.waitForSelector('.globe-stage[data-map-contrast="1"]'); await page.waitForTimeout(300);
    const enhanced = await pixels(page);
    assert.notEqual(original.hash, enhanced.hash, 'Map contrast changes actual GPU surface pixels'); assert(enhanced.lit > 2000);
    await page.screenshot({ path: `artifacts/country-borders-contrast-${viewport.width}.png` });
    await page.reload(); await page.waitForSelector('.globe-stage[data-assets-loaded="true"][data-map-contrast="1"]');
    await settings(page);
    for (const name of ['Country borders', 'Country names', 'Coastlines', 'City names']) assert(await page.getByLabel(name, { exact: true }).isChecked());
    await page.getByRole('button', { name: 'Reset map contrast', exact: true }).click();
    assert.equal(await page.getByLabel('Map contrast', { exact: true }).inputValue(), '50');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(external, []); assert.deepEqual(errors, []);
    await context.close();
  }
  for (const missing of ['names', 'borders']) {
    const context = await contextFor({ width: 1440, height: 960 }, { countryNames: true, countryBorders: true, coastlines: true });
    const page = await context.newPage();
    await page.route(missing === 'names' ? '**/assets/earth-countries.json' : '**/assets/earth-borders.geojson', route => route.abort());
    await page.goto(url); await region(page, 'europe');
    await page.waitForSelector('.globe-stage[data-coastlines-visible="true"]');
    if (missing === 'names') {
      await page.waitForSelector('.globe-stage[data-country-labels-loaded="unavailable"][data-country-borders-visible="true"]');
    } else {
      await page.waitForSelector('.globe-stage[data-geography-loaded="unavailable"][data-country-labels-loaded="true"]');
      assert(Number(await page.locator('.globe-stage').getAttribute('data-country-label-count')) > 0);
    }
    assert((await pixels(page)).lit > 2000, 'Optional geographic data failure leaves imagery and other layers usable');
    await context.close();
  }
  const legacy = await contextFor({ width: 1440, height: 960 }, { geography: true });
  const page = await legacy.newPage(); await page.goto(url); await settings(page);
  for (const name of ['Country borders', 'Coastlines', 'City names']) assert(await page.getByLabel(name, { exact: true }).isChecked());
  assert(!await page.getByLabel('Country names', { exact: true }).isChecked()); await legacy.close();
  console.log('Passed offline desktop/mobile country names, independent borders/coasts/cities, decluttering, real contrast, persistence/reset, legacy preferences, and missing-data fallback.');
} finally { await browser.close(); }
