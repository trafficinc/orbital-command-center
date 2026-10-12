import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const url = process.env.APP_URL || 'http://127.0.0.1:8000';
const compiled = await build({ entryPoints: ['scripts/fixtures/recovery.tsx'], bundle: true,
  write: false, jsx: 'automatic', minify: true, define: { 'process.env.NODE_ENV': '"production"' } });
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ executablePath, headless: true });
await mkdir('artifacts', { recursive: true });

async function crash(page) {
  await page.getByRole('button', { name: 'Trigger render failure', exact: true }).click();
  await page.getByRole('heading', { name: 'The app encountered an error', exact: true }).waitFor();
  assert.equal(await page.locator('#recovery-title').evaluate(element => document.activeElement === element), true);
}

try {
  for (const viewport of [{ width: 1440, height: 960 }, { width: 360, height: 740 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    await page.route('**/__recovery-fixture', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/__recovery-fixture.js"></script></body></html>' }));
    await page.route('**/__recovery-fixture.js', route => route.fulfill({ contentType: 'text/javascript', body: compiled.outputFiles[0].text }));
    await page.addInitScript(() => {
      if (localStorage.getItem('recovery-fixture-seeded')) return;
      localStorage.setItem('recovery-fixture-seeded', '1');
      for (const key of ['orbital-preferences', 'orbital-display-budget', 'orbital-catalog-filters', 'orbital-timezone']) localStorage.setItem(key, 'fixture-value');
      localStorage.setItem('orbital-favorites', '["25544"]');
      localStorage.setItem('orbital-observer', '{"name":"Home"}');
    });
    await page.goto(`${url}/__recovery-fixture`);
    await crash(page);
    await page.getByText('Error details', { exact: true }).click();
    assert((await page.locator('.recovery-details pre').textContent()).includes('<img'));
    assert.equal(await page.locator('img').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: `artifacts/recovery-${viewport.width}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Reset display settings', exact: true }).click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await page.evaluate(() => localStorage.getItem('orbital-timezone')), 'fixture-value');
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Reload app', exact: true }).click()]);
    await page.getByText('Fixture ready', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('orbital-timezone')), 'fixture-value', 'Normal reload preserves preferences');
    await crash(page);
    await page.getByRole('button', { name: 'Reset display settings', exact: true }).click();
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Reset and reload', exact: true }).click()]);
    await page.getByText('Fixture ready', { exact: true }).waitFor();
    const stored = await page.evaluate(() => ({ display: ['orbital-preferences', 'orbital-display-budget', 'orbital-catalog-filters', 'orbital-timezone'].map(key => localStorage.getItem(key)),
      favorites: localStorage.getItem('orbital-favorites'), observer: localStorage.getItem('orbital-observer') }));
    assert(stored.display.every(value => value === null));
    assert.equal(stored.favorites, '["25544"]'); assert.equal(stored.observer, '{"name":"Home"}');
    await crash(page);
    await page.getByRole('button', { name: 'Reset display settings', exact: true }).click();
    await page.evaluate(() => { Storage.prototype.removeItem = () => { throw new Error('Storage denied'); }; });
    await page.getByRole('button', { name: 'Reset and reload', exact: true }).click();
    await page.locator('.recovery-reset-error').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Reload app', exact: true }).count(), 1);
    await context.close();
  }
  console.log('Passed real React render failure capture, desktop/mobile recovery, keyboard focus, escaped diagnostics, reload, reset confirmation, retained user data, and denied-storage handling.');
} finally { await browser.close(); }
