import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';

const url = process.env.APP_URL || 'http://127.0.0.1:8000';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ executablePath, headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
async function settle(page) {
  await page.evaluate(() => { window.dragCamera = { position: '', since: performance.now() }; });
  await page.waitForFunction(() => {
    const stage = document.querySelector('.globe-stage'), check = window.dragCamera;
    const position = JSON.parse(stage.dataset.cameraPosition).map(value => value.toFixed(4)).join(',');
    if (position !== check.position) { check.position = position; check.since = performance.now(); }
    return performance.now() - check.since > 400;
  });
}
async function position(page) { return JSON.parse(await page.locator('.globe-stage').getAttribute('data-camera-position')); }
function angle(a, b) {
  return Math.acos(Math.max(-1, Math.min(1, a.reduce((sum, value, i) => sum + value * b[i], 0) / Math.hypot(...a) / Math.hypot(...b))));
}
async function drag(page, touch) {
  const box = await page.locator('canvas').boundingBox(), before = await position(page);
  const x = Math.round(box.x + box.width * 0.4), y = Math.round(box.y + box.height * 0.5);
  if (touch) {
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
    for (let i = 1; i <= 8; i++) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + i * 10, y, id: 1 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await session.detach();
  } else {
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 80, y, { steps: 8 }); await page.mouse.up();
  }
  await settle(page);
  return angle(before, await position(page));
}
try {
  for (const touch of [false, true]) {
    const context = await browser.newContext({ viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 960 }, hasTouch: touch });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('orbital-preferences', JSON.stringify({ grid: false, lighting: false, trail: false, quality: 'low' }));
      localStorage.setItem('orbital-display-budget', '100');
    });
    await page.goto(url); await page.waitForSelector('.globe-stage[data-assets-loaded="true"]'); await settle(page);
    const overview = await drag(page, touch);
    await page.getByRole('button', { name: 'Display settings', exact: true }).filter({ visible: true }).click();
    await page.getByLabel('View map region').selectOption('us');
    await page.waitForFunction(() => Number(document.querySelector('.globe-stage').dataset.cameraRadius) < 1.3); await settle(page);
    const regional = await drag(page, touch);
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click(); await settle(page);
    const close = await drag(page, touch);
    assert(overview > 0.1 && regional > 0 && close > 0, 'Dragging remains responsive at every zoom');
    assert(regional < overview / 8, 'The same drag moves much less at regional zoom');
    assert(close < regional * 0.6, 'Closer zoom slows dragging further');
    assert(Number(await page.locator('.globe-stage').getAttribute('data-camera-radius')) >= 1.06);
    assert.deepEqual(errors, []);
    console.log(`${touch ? 'Touch' : 'Mouse'} drag angles: ${[overview, regional, close].map(value => (value * 180 / Math.PI).toFixed(2)).join(' / ')} degrees`);
    await context.close();
  }
  console.log('Passed actual mouse/touch drag sensitivity at overview, regional, and closest zoom.');
} finally { await browser.close(); }
