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
try {
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    const mobile = viewport.width < 600, context = await browser.newContext({ viewport, hasTouch: mobile });
    const page = await context.newPage(), errors = [], external = [];
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) { external.push(route.request().url()); return route.abort(); }
      return route.continue();
    });
    await page.addInitScript(() => {
      localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: false, trail: true, quality: 'balanced' }));
      localStorage.setItem('orbital-display-budget', '2000');
    });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /Shader|WebGL|THREE|GL_INVALID/.test(message.text())) errors.push(message.text()); });
    await page.goto(url); await page.waitForSelector('.globe-stage[data-assets-loaded="true"]');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    await page.waitForFunction(() => Number(document.querySelector('.globe-stage').dataset.satelliteClusters) > 0, null, { timeout: 60000 });
    const distantOpacity = Number(await page.locator('.globe-stage').getAttribute('data-border-opacity'));
    await page.screenshot({ path: `artifacts/visual-overview-${viewport.width}.png` });
    const badge = page.locator('.satellite-cluster').first();
    if (mobile) await badge.tap(); else await badge.click();
    const panel = page.getByRole('dialog', { name: 'Grouped satellites' }); await panel.waitFor();
    const member = panel.locator('li button').first();
    const selected = (await member.locator('small').innerText()).replace('NORAD ', '');
    assert((await panel.locator('li button').count()) <= 20);
    await member.click();
    await page.waitForFunction(id => {
      const stage = document.querySelector('.globe-stage');
      return stage.dataset.markerMode === 'exact' && stage.dataset.markerId === id;
    }, selected);
    const sample = await page.locator('.globe-stage').evaluate(stage => ({ timestamp: stage.dataset.markerUtc, xyz: JSON.parse(stage.dataset.markerEcef) }));
    const exact = await (await page.request.get(`${url}/api/satellites/${selected}/position`, { params: { timestamp: sample.timestamp } })).json();
    assert(Math.hypot(...sample.xyz.map((value, i) => value - exact.ecef_km[i])) < 1e-8, 'Clustering preserves exact SGP4 selection');
    const inspector = page.locator('.object-inspector');
    assert(await inspector.locator('dl dt').first().evaluate(element => parseFloat(getComputedStyle(element).fontSize) >= 11));
    assert(await inspector.evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'Larger text stays inside the inspector');
    if (mobile) await page.getByRole('button', { name: 'Close inspector', exact: true }).click();
    const before = await page.locator('.globe-stage').getAttribute('data-rendered-objects');
    await settings(page); await page.getByLabel('Group distant satellites', { exact: true }).uncheck(); await close(page);
    await page.waitForSelector('.globe-stage[data-satellite-clusters="0"]');
    assert.equal(await page.locator('.satellite-cluster').count(), 0);
    assert.equal(await page.locator('.globe-stage').getAttribute('data-rendered-objects'), before, 'Grouping does not truncate sampled satellites');
    await settings(page); await page.getByLabel('Group distant satellites', { exact: true }).check(); await close(page);
    await page.waitForFunction(() => Number(document.querySelector('.globe-stage').dataset.satelliteClusters) > 0);
    await page.locator('.satellite-cluster').first().click();
    await page.getByRole('button', { name: 'Zoom to group', exact: true }).click();
    await panel.waitFor({ state: 'detached' });
    await settings(page);
    for (const name of ['Country names', 'Country borders', 'Coastlines', 'City names']) await page.getByLabel(name, { exact: true }).check();
    await page.getByLabel('View map region').selectOption('europe');
    await page.waitForSelector('.globe-stage[data-country-labels-loaded="true"][data-country-borders-visible="true"][data-satellite-clusters="0"]');
    await page.waitForFunction(() => {
      const stage = document.querySelector('.globe-stage');
      return Number(stage.dataset.cameraRadius) < 1.3 && stage.dataset.offlineMapReady === 'true';
    });
    const country = page.locator('.globe-country-label:not([hidden])').filter({ hasText: 'Germany' }); await country.waitFor();
    const style = await country.evaluate(element => {
      const css = getComputedStyle(element); return { background: css.backgroundColor, border: css.borderWidth, size: parseFloat(css.fontSize), shadow: css.textShadow };
    });
    assert.equal(style.background, 'rgba(0, 0, 0, 0)'); assert.equal(style.border, '0px'); assert.notEqual(style.shadow, 'none');
    const citySize = await page.locator('.globe-city-label').first().evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    assert(style.size > citySize, 'Country and city labels have distinct hierarchy');
    const closeOpacity = Number(await page.locator('.globe-stage').getAttribute('data-border-opacity'));
    assert(closeOpacity > distantOpacity * 2, 'Borders fade at overview and strengthen at close zoom');
    await page.screenshot({ path: `artifacts/visual-regional-${viewport.width}.png` });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    await context.close();
  }
  console.log('Passed offline desktop/mobile cluster selection and expansion, exact readings, grouping controls/counts, country halos, label hierarchy, adaptive borders, and readable inspector layout.');
} finally { await browser.close(); }
