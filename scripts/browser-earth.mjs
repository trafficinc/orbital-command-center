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
    let lit = 0, varied = 0;
    for (let i = 4; i < bytes.length; i += 16) {
      if (bytes[i] + bytes[i + 1] + bytes[i + 2] > 60) lit++;
      if (Math.abs(bytes[i] - bytes[i - 4]) > 4) varied++;
    }
    return { lit, varied, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE), width: canvas.width, cssWidth: canvas.clientWidth };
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
    assert((await pixels(page)).lit > 2000, 'Rotated close-up remains framed');
    await page.screenshot({ path: `artifacts/earth-rotated-${viewport.width}.png` });
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await page.waitForSelector('.globe-stage[data-future-orbit-visible="true"][data-past-orbit-visible="true"]');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click();
    await page.getByLabel('Terrain shading', { exact: true }).check();
    await page.getByLabel('Day / night lighting', { exact: true }).check();
    await page.getByLabel('Borders, coastlines & cities', { exact: true }).check();
    await page.getByLabel('Geometric footprint & horizon', { exact: true }).check();
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.waitForSelector('.globe-stage[data-geography-loaded="true"][data-terrain-enabled="true"][data-coverage-visible="true"]');
    const visual = await page.locator('.globe-stage').evaluate(stage => ({
      arrowCount: Number(stage.dataset.orbitArrowCount), cities: Number(stage.dataset.cityLabelCount),
      revision: stage.dataset.orbitRevision, markerPixels: Number(stage.dataset.markerPixels) }));
    assert(visual.arrowCount > 0 && visual.arrowCount <= 6 && visual.cities <= 6 && visual.markerPixels >= 2);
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
    assert(sceneCamera.radius >= 1.55 && Math.hypot(...sceneCamera.target) <= 0.4001, 'Cursor zoom stays outside Earth with a bounded target');
    assert((await pixels(page)).lit > 2000);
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
  assert((await pixels(page)).lit > 2000, 'Detail failure leaves base globe usable');
  await page.close();
  const fallback = await browser.newPage();
  await fallback.addInitScript(() => localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: true, trail: true, quality: 'balanced', geography: true, relief: true })));
  await fallback.route('**/assets/earth-normal-2k.png', route => route.abort());
  await fallback.route('**/assets/*.geojson', route => route.abort());
  await fallback.goto(url); await fallback.waitForSelector('.globe-stage[data-assets-loaded="true"][data-terrain-loaded="unavailable"][data-geography-loaded="unavailable"]');
  assert((await pixels(fallback)).lit > 2000, 'Unavailable optional layers cannot blank the globe');
  await fallback.close();
  console.log('Passed desktop/mobile close-up Earth pixels, Retina rendering, quality tiers, rotation, and missing-detail fallback.');
} finally { await browser.close(); }
