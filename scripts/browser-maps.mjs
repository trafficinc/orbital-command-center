import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';

const url = process.env.APP_URL || 'http://127.0.0.1:8000';
const origin = new URL(url).origin;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ executablePath, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('artifacts', { recursive: true });
async function settings(page) {
  await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click();
}
async function region(page, value) { await settings(page); await page.getByLabel('View map region').selectOption(value); }
async function pixels(page) {
  return page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    const bytes = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    let lit = 0, gradient = 0;
    for (let i = 4; i < bytes.length; i += 16) {
      if (bytes[i] + bytes[i + 1] + bytes[i + 2] > 40) lit++;
      gradient += Math.abs(bytes[i] - bytes[i - 4]);
    }
    return { lit, gradient };
  });
}
try {
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const external = [], errors = [];
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) { external.push(route.request().url()); return route.abort(); }
      return route.continue();
    });
    await context.addInitScript(() => {
      localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: false, trail: false, quality: 'balanced', relief: true }));
      localStorage.setItem('orbital-display-budget', '100');
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /THREE|Shader|WebGL|GL_INVALID/.test(message.text())) errors.push(message.text()); });
    await page.goto(url);
    await page.waitForSelector('.globe-stage[data-assets-loaded="true"][data-offline-maps-available="true"]');
    for (const value of ['us', 'canada', 'europe']) {
      await region(page, value);
      await page.waitForFunction(value => {
        const stage = document.querySelector('.globe-stage');
        const targets = { us: [39, -98], canada: [60, -102], europe: [50.5, 10] };
        const [x, y, z] = JSON.parse(stage?.dataset.cameraPosition || '[0,0,0]');
        const lat = Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI, lon = Math.atan2(-z, x) * 180 / Math.PI;
        return Math.abs(lat - targets[value][0]) < 0.3 && Math.abs(lon - targets[value][1]) < 0.3 && Number(stage?.dataset.cameraRadius) < 1.3 && Number(stage.dataset.regionalMapTiles) > 0 &&
          Number(stage.dataset.offlineTerrainTiles) > 0 && stage.dataset.offlineMapReady === 'true';
      }, value);
      const sampled = await pixels(page);
      assert(sampled.lit > 2000 && sampled.gradient > 2000, 'Local imagery contains visible surface detail');
      assert(Number(await page.locator('.globe-stage').getAttribute('data-offline-map-tiles')) <= 8);
      await page.screenshot({ path: `artifacts/offline-map-${value}-${viewport.width}.png` });
    }
    await settings(page); await page.getByLabel('Offline map detail', { exact: true }).uncheck();
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.waitForSelector('.globe-stage[data-offline-map-tiles="0"]');
    assert((await pixels(page)).lit > 2000, 'Disabling detail keeps the local base globe');
    await settings(page); await page.getByLabel('Offline map detail', { exact: true }).check();
    await page.getByLabel('Rendering quality').selectOption('low');
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.waitForSelector('.globe-stage[data-earth-texture-width="2048"][data-offline-map-tiles="0"]');
    const attribution = await page.locator('.map-attribution').boundingBox(), toolbar = await page.locator('.scene-toolbar').boundingBox();
    assert(attribution.x + attribution.width <= toolbar.x || attribution.y + attribution.height <= toolbar.y || attribution.y >= toolbar.y + toolbar.height, 'Map credits do not obscure camera controls');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(external, [], 'Map runtime makes no external requests');
    assert.deepEqual(errors, []);
    await context.close();
  }
  for (const missing of ['manifest', 'images', 'terrain']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: false, trail: false, quality: 'balanced', relief: true }));
      localStorage.setItem('orbital-display-budget', '100');
    });
    await page.route(missing === 'manifest' ? '**/assets/maps/manifest.json' : missing === 'images' ? '**/assets/maps/*.jpg' : '**/assets/maps/*-terrain.json', route => route.abort());
    await page.goto(url); await page.waitForSelector('.globe-stage[data-assets-loaded="true"]');
    await region(page, 'us'); await page.waitForTimeout(3500);
    if (missing === 'manifest') assert.equal(await page.locator('.globe-stage').getAttribute('data-offline-maps-available'), 'false');
    else if (missing === 'images') assert.equal(await page.locator('.globe-stage').getAttribute('data-offline-map-tiles'), '0');
    else {
      assert(Number(await page.locator('.globe-stage').getAttribute('data-regional-map-tiles')) > 0);
      assert.equal(await page.locator('.globe-stage').getAttribute('data-offline-terrain-tiles'), '0');
    }
    assert((await pixels(page)).lit > 2000, `Missing ${missing} cannot blank the globe`);
    await context.close();
  }
  console.log('Passed offline-only desktop/mobile regional maps, elevation, bounded tiles, controls, low quality, and missing-file fallback.');
} finally { await browser.close(); }
