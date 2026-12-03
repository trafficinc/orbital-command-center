import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const url = process.env.APP_URL || 'http://127.0.0.1:8000';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ executablePath, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
await mkdir('artifacts', { recursive: true });

async function pixels(page) {
  return page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    const bytes = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    let lit = 0, varied = 0, surface = 0;
    for (let i = 4; i < bytes.length; i += 16) {
      if (bytes[i] + bytes[i + 1] + bytes[i + 2] > 60) lit++;
      if (bytes[i + 3] > 0) surface++;
      if (Math.abs(bytes[i] - bytes[i - 4]) > 4) varied++;
    }
    return { lit, varied, surface, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE), width: canvas.width, cssWidth: canvas.clientWidth };
  });
}

async function quality(page, value) {
  await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click();
  await page.getByLabel('Rendering quality').selectOption(value);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
}

async function zoom(page) {
  for (let i = 0; i < 10; i++) {
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await page.waitForTimeout(500);
  }
}

async function groundPixels(page) {
  return page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    const x = Math.floor(canvas.width * 0.35), y = Math.floor(canvas.height * 0.35);
    const width = Math.floor(canvas.width * 0.3), height = Math.floor(canvas.height * 0.3);
    const bytes = new Uint8Array(width * height * 4);
    gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    let total = 0, gradient = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      total += bytes[i] + bytes[i + 1] + bytes[i + 2];
      if ((i / 4) % width) gradient += Math.abs(bytes[i] - bytes[i - 4]) + Math.abs(bytes[i + 1] - bytes[i - 3]) + Math.abs(bytes[i + 2] - bytes[i - 2]);
    }
    return { mean: total / (width * height * 3), gradient: gradient / (width * height * 3) };
  });
}

async function groundClarity(page, percent) {
  await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click();
  await page.getByLabel('Night ground clarity', { exact: true }).fill(String(percent));
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.waitForSelector(`.globe-stage[data-night-ground-clarity="${percent / 100}"]`);
  await page.waitForTimeout(150);
}

async function rotateToLand(page) {
  const box = await page.locator('canvas').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.345, { steps: 16 });
  await page.mouse.up();
  await page.evaluate(() => { window.earthCameraCheck = { position: '', since: performance.now() }; });
  await page.waitForFunction(() => {
    const check = window.earthCameraCheck;
    const position = JSON.parse(document.querySelector('.globe-stage').dataset.cameraPosition).map(value => value.toFixed(5)).join(',');
    if (check.position !== position) { check.position = position; check.since = performance.now(); }
    return performance.now() - check.since > 500;
  });
  await page.waitForSelector('.globe-stage[data-offline-map-ready="true"]');
}

try {
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [], detailRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /THREE|Shader|WebGL|GL_INVALID/.test(message.text())) errors.push(message.text()); });
    page.on('request', request => { if (/earth-(day-(4k|8k)|night-4k)/.test(request.url())) detailRequests.push(request.url()); });
    await page.addInitScript(() => localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: false, trail: true, quality: 'balanced' })));
    await page.goto(url);
    await page.waitForSelector('.globe-stage[data-assets-loaded="true"]');
    assert((await pixels(page)).lit > 2000);
    // The closer zoom can fill the frame with featureless Atlantic water. Use known land for detail assertions.
    await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click();
    await page.getByLabel('View map region').selectOption('europe');
    await page.waitForFunction(() => {
      const [x, y, z] = JSON.parse(document.querySelector('.globe-stage').dataset.cameraPosition);
      return Math.abs(Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI - 50.5) < 0.3 &&
        Math.abs(Math.atan2(-z, x) * 180 / Math.PI - 10) < 0.3;
    });
    await zoom(page);
    const supported = (await pixels(page)).maxTextureSize;
    await page.waitForSelector(`.globe-stage[data-earth-texture-width="${supported >= 4096 ? 4096 : 2048}"]`);
    const close = await pixels(page);
    assert(close.lit > 2000 && close.varied > 100, 'Close-up Earth has nonblank surface detail');
    assert(Math.abs(close.width / close.cssWidth - 2) < 0.02, 'Balanced supports Retina pixels');
    await page.screenshot({ path: `artifacts/earth-balanced-${viewport.width}.png` });
    await quality(page, 'high');
    await page.waitForSelector(`.globe-stage[data-earth-texture-width="${supported >= 8192 ? 8192 : supported >= 4096 ? 4096 : 2048}"]`);
    await page.screenshot({ path: `artifacts/earth-high-${viewport.width}.png` });
    const box = await page.locator('canvas').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.6, { steps: 20 }); await page.mouse.up();
    await page.waitForTimeout(800);
    assert((await pixels(page)).surface > 2000, 'Rotated close-up retains rendered surface, including dark water');
    await page.screenshot({ path: `artifacts/earth-rotated-${viewport.width}.png` });
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await page.waitForSelector('.globe-stage[data-future-orbit-visible="true"][data-past-orbit-visible="true"]');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click();
    await page.getByLabel('Terrain shading', { exact: true }).check();
    await page.getByLabel('Day / night lighting', { exact: true }).check();
    for (const name of ['Country borders', 'Coastlines', 'City names']) await page.getByLabel(name, { exact: true }).check();
    await page.getByLabel('Geometric footprint & horizon', { exact: true }).check();
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.waitForSelector('.globe-stage[data-geography-loaded="true"][data-terrain-enabled="true"][data-coverage-visible="true"]');
    // Pausing starts a fresh orbital buffer; wait for its track to resynchronize after loading overlays.
    await page.waitForSelector('.globe-stage[data-future-orbit-visible="true"][data-past-orbit-visible="true"]');
    const visual = await page.locator('.globe-stage').evaluate(stage => ({
      arrowCount: Number(stage.dataset.orbitArrowCount), cities: Number(stage.dataset.cityLabelCount),
      revision: stage.dataset.orbitRevision, markerPixels: Number(stage.dataset.markerPixels) }));
    assert(visual.arrowCount > 0 && visual.arrowCount <= 6 && visual.cities <= 6 && visual.markerPixels >= 2, JSON.stringify(visual));
    assert.equal(visual.revision, (await (await page.request.get(`${url}/api/status`)).json()).revision);
    const labels = await page.locator('.globe-city-label:not([hidden])').evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }));
    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i], b = labels[j];
      assert(!(a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y), 'City labels do not overlap');
    }
    await page.screenshot({ path: `artifacts/globe-overlays-${viewport.width}.png` });
    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.45);
    await page.mouse.wheel(0, -500); await page.waitForTimeout(700);
    const sceneCamera = await page.locator('.globe-stage').evaluate(stage => ({ radius: Number(stage.dataset.cameraRadius), target: JSON.parse(stage.dataset.cameraTarget) }));
    assert(sceneCamera.radius >= 1.06 && Math.hypot(...sceneCamera.target) <= 0.4001, 'Cursor zoom stays outside Earth with a bounded target');
    assert((await pixels(page)).surface > 2000, 'Cursor zoom retains rendered ground even on a dark ocean');
    await quality(page, 'low');
    await page.waitForSelector('.globe-stage[data-earth-texture-width="2048"]');
    await page.waitForSelector('.globe-stage[data-terrain-enabled="false"]');
    assert(Math.abs((await pixels(page)).width / close.cssWidth - 1) < 0.02);
    assert.equal(detailRequests.filter(value => value.endsWith('earth-day-8k.jpg')).length, supported >= 8192 ? 1 : 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []);
    await context.close();
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await page.route('**/assets/earth-day-*k.jpg', route => route.abort());
  await page.goto(url); await page.waitForSelector('.globe-stage[data-assets-loaded="true"]');
  await zoom(page); await page.waitForTimeout(1000);
  assert.equal(await page.locator('.globe-stage').getAttribute('data-earth-texture-width'), '2048');
  assert((await pixels(page)).surface > 2000, 'Detail failure leaves base globe usable, including dark ocean');
  await page.close();
  const fallback = await browser.newPage();
  await fallback.addInitScript(() => localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: true, trail: true, quality: 'balanced', geography: true, relief: true })));
  await fallback.route('**/assets/earth-normal-2k.png', route => route.abort());
  await fallback.route('**/assets/*.geojson', route => route.abort());
  await fallback.goto(url); await fallback.waitForSelector('.globe-stage[data-assets-loaded="true"][data-terrain-loaded="unavailable"][data-geography-loaded="unavailable"]');
  assert((await pixels(fallback)).surface > 2000, 'Unavailable optional layers cannot blank the globe');
  await fallback.close();
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    let daySide = false;
    await page.addInitScript(() => {
      if (localStorage.getItem('night-ground-fixture')) return;
      localStorage.setItem('night-ground-fixture', '1');
      localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: true, trail: false, quality: 'balanced', relief: true, nightGroundClarity: 0.5 }));
    });
    await page.route('**/api/positions', async route => {
      const response = await route.fetch(), body = await response.json();
      const direction = [-2.6, 3, -1.3].map(value => value / Math.hypot(2.6, 3, 1.3) * (daySide ? -1 : 1));
      body.sun_ecef = direction;
      if (body.sun_samples) body.sun_samples.directions_ecef = body.sun_samples.offsets_seconds.map(() => direction);
      await route.fulfill({ response, json: body });
    });
    await page.goto(url);
    await page.waitForSelector('.globe-stage[data-assets-loaded="true"][data-marker-mode="interpolated"][data-terrain-enabled="true"]');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    await page.waitForSelector('.globe-stage[data-marker-mode="exact"]');
    await zoom(page);
    const supported = (await pixels(page)).maxTextureSize;
    await page.waitForSelector(`.globe-stage[data-earth-texture-width="${supported >= 4096 ? 4096 : 2048}"]`);
    await rotateToLand(page);
    await groundClarity(page, 0); const dark = await groundPixels(page);
    await page.screenshot({ path: `artifacts/night-ground-dark-${viewport.width}.png` });
    await groundClarity(page, 100); const enhanced = await groundPixels(page);
    assert(enhanced.mean > dark.mean + 8 && enhanced.gradient > dark.gradient, 'Enhanced night ground reveals local surface contrast');
    await page.screenshot({ path: `artifacts/night-ground-clear-${viewport.width}.png` });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbital-preferences')).nightGroundClarity), 1);
    daySide = true; await page.reload();
    await page.waitForSelector('.globe-stage[data-assets-loaded="true"][data-marker-mode="interpolated"][data-terrain-enabled="true"][data-night-ground-clarity="1"]');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    await page.waitForSelector('.globe-stage[data-marker-mode="exact"]'); await zoom(page);
    await page.waitForSelector(`.globe-stage[data-earth-texture-width="${supported >= 4096 ? 4096 : 2048}"]`);
    await rotateToLand(page);
    const dayEnhanced = await groundPixels(page); await groundClarity(page, 0); const dayDark = await groundPixels(page);
    assert(Math.abs(dayEnhanced.mean - dayDark.mean) < 0.5, 'Night ground control leaves daytime rendering unchanged');
    await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click();
    await page.getByRole('button', { name: 'Reset night ground clarity', exact: true }).click();
    assert.equal(await page.getByLabel('Night ground clarity', { exact: true }).inputValue(), '50');
    await page.getByLabel('Day / night lighting', { exact: true }).uncheck();
    assert(await page.getByLabel('Night ground clarity', { exact: true }).isDisabled());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await context.close();
  }
  console.log('Passed desktop/mobile close-up Earth pixels, quality tiers, overlays, missing-detail fallback, night ground contrast, saved controls, and unchanged daytime rendering.');
} finally { await browser.close(); }
