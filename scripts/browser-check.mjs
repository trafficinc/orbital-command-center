import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const url = process.env.APP_URL || 'http://127.0.0.1:8000';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ executablePath, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
await mkdir('artifacts', { recursive: true });

async function canvasPixels(page) {
  return page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) throw new Error('No WebGL context');
    const data = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
    let lit = 0, hash = 0;
    for (let i = 0; i < data.length; i += 16) {
      if (data[i] + data[i + 1] + data[i + 2] > 40) lit++;
      hash = (hash * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7) | 0;
    }
    return { lit, hash, width: canvas.width, height: canvas.height };
  });
}

async function verifyPausedReading(page) {
  await page.waitForFunction(() => {
    const scene = document.querySelector('.globe-stage');
    const inspector = document.querySelector('.object-inspector');
    const app = document.querySelector('.app-shell');
    return scene?.dataset.markerMode === 'exact' && scene.dataset.markerUtc === inspector?.dataset.readingUtc &&
      Date.parse(scene.dataset.markerUtc) === Date.parse(app?.dataset.simulationUtc) &&
      scene.dataset.markerId === inspector?.dataset.readingId;
  });
  const sample = await page.locator('.globe-stage').evaluate(scene => ({
    id: scene.dataset.markerId, utc: scene.dataset.markerUtc, xyz: JSON.parse(scene.dataset.markerEcef),
  }));
  const response = await page.request.get(`${url}/api/satellites/${sample.id}/position?timestamp=${encodeURIComponent(sample.utc)}`);
  assert(response.ok());
  const exact = await response.json();
  assert(Math.hypot(...sample.xyz.map((value, index) => value - exact.ecef_km[index])) < 1e-8,
    'Paused Three.js marker must match the exact SGP4 sample');
}

try {
  for (const viewport of [{ width: 1440, height: 960 }, { width: 900, height: 900 },
    { width: 390, height: 844 }, { width: 360, height: 740 }]) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(url);
    await page.waitForSelector('.globe-stage[data-assets-loaded="true"]');
    await page.waitForFunction(() => document.querySelector('.live-indicator')?.textContent?.includes('Running'));
    const before = await canvasPixels(page);
    assert(before.lit > 2000, 'Globe canvas must contain visible imagery');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'No horizontal overflow');
    await page.screenshot({ path: `artifacts/mission-${viewport.width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    await page.getByLabel('Playback speed').selectOption('60');
    await page.waitForTimeout(1500);
    const moving = await canvasPixels(page);
    await page.waitForTimeout(1200);
    assert.notEqual((await canvasPixels(page)).hash, moving.hash, 'Satellite scene must move');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    if (viewport.width <= 660) await page.getByRole('button', { name: 'Open catalog', exact: true }).click();
    await page.getByLabel('Search satellites').fill('25544');
    await page.waitForFunction(() => document.querySelectorAll('.satellite-row').length === 1);
    assert.equal(await page.locator('.satellite-row').count(), 1);
    await page.locator('.satellite-select').click();
    await verifyPausedReading(page);
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await page.locator('.catalog-filter-controls summary').click();
    await page.getByLabel('Debris', { exact: true }).check();
    await page.getByText('No matching objects', { exact: true }).first().waitFor();
    await verifyPausedReading(page);
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await page.getByLabel('Payload', { exact: true }).check();
    await page.waitForFunction(() => document.querySelectorAll('.satellite-row').length === 2);
    await page.getByLabel('Science', { exact: true }).check();
    await page.waitForFunction(() => document.querySelectorAll('.satellite-row').length === 2);
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await page.locator('.catalog-filter-controls summary').click();
    if (viewport.width <= 900) await page.locator('.mobile-object-summary').click();
    await page.getByRole('button', { name: 'Locate object', exact: true }).click();
    if (viewport.width <= 900) await page.getByRole('button', { name: 'Close inspector', exact: true }).click();
    await page.waitForTimeout(1500);
    const centered = await canvasPixels(page);
    const canvas = await page.locator('canvas').boundingBox();
    assert(canvas && canvas.width > 100 && canvas.height > 200);
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await page.mouse.down();
    await page.mouse.move(canvas.x + canvas.width / 2 + 50, canvas.y + canvas.height / 2 + 20, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(600);
    assert.notEqual((await canvasPixels(page)).hash, centered.hash, 'Camera must respond to dragging');
    await page.getByRole('button', { name: 'Pass forecast', exact: true }).click();
    const geometricResponse = page.waitForResponse(response => response.url().endsWith('/api/passes') && response.status() === 200 && response.request().postDataJSON()?.visibility_mode === 'geometric');
    await page.getByRole('button', { name: 'All passes', exact: true }).click();
    const geometric = await (await geometricResponse).json();
    assert.equal(geometric.visibility_mode, 'geometric');
    await page.waitForSelector('.pass-row');
    assert((await page.locator('.pass-row').count()) > 0);
    assert(await page.getByRole('img', { name: /^Sky path from/ }).isVisible());
    await page.getByLabel('Darkness threshold').selectOption('-12');
    const visibleResponse = page.waitForResponse(response => response.url().endsWith('/api/passes') && response.status() === 200 && response.request().postDataJSON()?.visibility_mode === 'potentially_visible');
    await page.getByRole('button', { name: 'Viewing opportunities', exact: true }).click();
    const visible = await (await visibleResponse).json();
    assert.equal(visible.sun_max_altitude_deg, -12);
    assert.equal(visible.brightness_evaluated, false);
    assert.equal(visible.weather_evaluated, false);
    if (visible.viewing_window_count) {
      await page.waitForSelector('.pass-row');
      assert.equal(await page.locator('.pass-row').count(), visible.viewing_window_count);
    } else {
      await page.getByText('No viewing opportunities', { exact: true }).waitFor();
    }
    const restoredResponse = page.waitForResponse(response => response.url().endsWith('/api/passes') && response.status() === 200 && response.request().postDataJSON()?.visibility_mode === 'geometric');
    await page.getByRole('button', { name: 'All passes', exact: true }).click();
    await restoredResponse;
    await page.waitForSelector('.pass-row');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export passes to calendar', exact: true }).click();
    assert((await download).suggestedFilename().endsWith('.ics'));
    const slider = page.getByLabel('Sky path time', { exact: true });
    await slider.focus();
    await slider.press('Home');
    const firstReadout = await page.locator('.sky-readout').innerText();
    await slider.press('ArrowRight');
    assert.notEqual(await page.locator('.sky-readout').innerText(), firstReadout);
    await page.screenshot({ path: `artifacts/forecast-${viewport.width}.png`, fullPage: true });
    await page.locator('.pass-row').first().click();
    assert(await page.getByRole('button', { name: 'Play simulation', exact: true }).isVisible());
    await verifyPausedReading(page);
    if (viewport.width <= 900 && await page.getByRole('button', { name: 'Close inspector', exact: true }).isVisible()) {
      await page.getByRole('button', { name: 'Close inspector', exact: true }).click();
    }
    await page.getByRole('button', { name: 'Display settings', exact: true }).click();
    await page.getByLabel('Geographic grid', { exact: true }).check();
    const originalUtc = await page.locator('.app-shell').getAttribute('data-simulation-utc');
    const originalGeneration = await page.locator('.app-shell').getAttribute('data-clock-generation');
    await page.getByLabel('Display timezone', { exact: true }).fill('America/New_York');
    await page.getByLabel('Display timezone', { exact: true }).press('Enter');
    await page.waitForFunction(() => document.querySelector('.app-shell')?.dataset.timezone === 'America/New_York');
    assert.equal(await page.locator('.app-shell').getAttribute('data-simulation-utc'), originalUtc, 'Timezone changes must not seek');
    assert.equal(await page.locator('.app-shell').getAttribute('data-clock-generation'), originalGeneration);
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.getByLabel('Change simulation date', { exact: true }).fill('2026-03-08T02:30');
    await page.getByRole('heading', { name: 'Time unavailable', exact: true }).waitFor();
    assert.equal(await page.locator('.app-shell').getAttribute('data-simulation-utc'), originalUtc, 'A nonexistent local time must not seek');
    await page.getByRole('button', { name: 'Close time dialog', exact: true }).click();
    await page.getByLabel('Change simulation date', { exact: true }).fill('2026-11-01T01:30');
    await page.getByRole('heading', { name: 'Repeated local time', exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Apply time', exact: true }).isDisabled());
    await page.getByLabel(/^Later \(/).check();
    await page.getByRole('button', { name: 'Apply time', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.app-shell')?.dataset.simulationUtc === '2026-11-01T06:30:00.000Z');
    assert.equal(await page.getByLabel('Simulation time', { exact: true }).getAttribute('max'), '89999');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('orbital-timezone'))), 'America/New_York');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.app-shell')?.dataset.timezone === 'America/New_York');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: `artifacts/timezone-${viewport.width}.png`, fullPage: true });
    assert.equal(errors.length, 0, errors.join('\n'));
    await page.close();
    console.log(`Passed desktop/mobile interaction and canvas checks at ${viewport.width}x${viewport.height}`);
  }
  // Mock the maintainer API so browser QA never modifies the real shipped files.
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const base = await (await page.request.get(`${url}/api/status`)).json();
    base.groups = base.groups.map((source, index) => index ? source : { ...source, name: 'Fixture fleet', color: '#ff6688' });
    let requests = 0, savingUntil = 0;
    const state = () => ({ ...base, bundle: { enabled: true, token: 'browser-fixture',
      updating: Date.now() < savingUntil, last_error: null,
      updated_at: requests && Date.now() >= savingUntil ? '2030-01-01T00:00:00Z' : null,
      downloaded_at: base.groups[0].fetched_at, downloads: {}, revision: base.revision } });
    await page.route('**/api/status', route => route.fulfill({ json: state() }));
    await page.route('**/api/catalog/bundle', route => {
      assert.equal(route.request().headers()['x-bundle-token'], 'browser-fixture');
      requests++; savingUntil = Date.now() + 2000;
      return route.fulfill({ status: 202, json: state() });
    });
    await page.goto(url);
    await page.waitForSelector('.globe-stage[data-assets-loaded="true"]');
    const fleet = page.locator('.scene-legend').getByText('Fixture fleet', { exact: true });
    await fleet.waitFor();
    assert.equal(await fleet.locator('i').evaluate(element => element.style.backgroundColor), 'rgb(255, 102, 136)',
      'Source labels and colors must come from API configuration');
    await page.getByRole('button', { name: 'Data & credits', exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Update bundled data', exact: true }).click();
    await page.getByRole('button', { name: 'Updating bundled data', exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Updating bundled data', exact: true }).isDisabled());
    await page.getByText('Bundle saved', { exact: true }).waitFor();
    assert.equal(requests, 1);
    assert(await page.getByText('Last bundle saved', { exact: true }).isVisible());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await page.screenshot({ path: `artifacts/bundle-${width}.png`, fullPage: true });
    await page.close();
    console.log(`Passed maintainer bundle action and progress UI at ${width}px`);
  }
} finally { await browser.close(); }
