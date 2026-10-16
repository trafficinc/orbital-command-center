import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';

const url = process.env.APP_URL || 'http://127.0.0.1:8000';
const seconds = Number(process.env.CATALOG_BENCH_SECONDS || 6);
assert(Number.isFinite(seconds) && seconds >= 3 && seconds <= 60, 'CATALOG_BENCH_SECONDS must be 3-60');
const software = process.env.ORBIT_BROWSER_SOFTWARE === '1';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const browser = await chromium.launch({ executablePath, headless: true, args: software
  ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [] });
await mkdir('artifacts', { recursive: true });
const report = { measured_at: new Date().toISOString(), url, software_override: software,
  browser: browser.version(), warmup_seconds: 3, sample_seconds: seconds, runs: [], workflows: [] };

async function pixels(page) {
  return page.locator('canvas').evaluate(canvas => {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) throw new Error('WebGL unavailable');
    const bytes = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    let lit = 0, hash = 0;
    for (let i = 0; i < bytes.length; i += 16) {
      if (bytes[i] + bytes[i + 1] + bytes[i + 2] > 40) lit++;
      hash = (hash * 31 + bytes[i] + bytes[i + 1] * 3 + bytes[i + 2] * 7) | 0;
    }
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return { lit, hash, renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) };
  });
}

async function catalog(page, open) {
  if (await page.getByRole('button', { name: 'Open catalog', exact: true }).isVisible()) {
    const isOpen = await page.locator('.catalog-sidebar').evaluate(element => element.classList.contains('mobile-open'));
    if (open !== isOpen) await page.getByRole('button', { name: open ? 'Open catalog' : 'Close catalog', exact: true }).click();
  }
}

async function ready(page, matching) {
  await page.waitForFunction(expected => {
    const coverage = document.querySelector('.catalog-coverage');
    return coverage?.dataset.sampling === 'false' && (expected === null || Number(coverage.dataset.matching) === expected);
  }, matching ?? null, { timeout: 90000 });
}

async function exact(page) {
  await page.waitForFunction(() => {
    const stage = document.querySelector('.globe-stage');
    return stage?.dataset.markerMode === 'exact' && stage.dataset.markerUtc === document.querySelector('.app-shell')?.dataset.simulationUtc &&
      stage.dataset.markerUtc === document.querySelector('.object-inspector')?.dataset.readingUtc;
  });
  const sample = await page.locator('.globe-stage').evaluate(stage => ({
    id: stage.dataset.markerId, timestamp: stage.dataset.markerUtc, xyz: JSON.parse(stage.dataset.markerEcef) }));
  const response = await page.request.get(`${url}/api/satellites/${sample.id}/position`, { params: { timestamp: sample.timestamp } });
  assert(response.ok());
  const reading = await response.json();
  assert(Math.hypot(...sample.xyz.map((value, index) => value - reading.ecef_km[index])) < 1e-8);
}

try {
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /WebGL|Shader|GL_INVALID/.test(message.text())) errors.push(message.text()); });
    await page.addInitScript(() => {
      localStorage.removeItem('orbital-catalog-filters');
      localStorage.setItem('orbital-display-budget', '100');
      localStorage.setItem('orbital-preferences', JSON.stringify({ quality: 'balanced', lighting: true, trail: true, relief: true }));
    });
    const start = performance.now();
    await page.goto(url);
    await page.waitForSelector('.globe-stage[data-assets-loaded="true"]');
    await ready(page);
    const firstUsableSeconds = (performance.now() - start) / 1000;
    const status = await (await page.request.get(`${url}/api/status`)).json();
    assert(status.count >= 10000 && status.groups.some(source => source.id === 'starlink') && status.groups.some(source => source.id === 'oneweb'),
      'Use a running backend with the enabled Starlink/OneWeb bundles');
    for (const budget of [1000, 2000, 5000, 10000]) {
      await catalog(page, true);
      const tick = performance.now();
      await Promise.all([page.waitForResponse(response => response.url().endsWith('/api/catalog/display') &&
        response.request().postDataJSON()?.budget === budget), page.getByLabel('Globe object budget', { exact: true }).selectOption(String(budget))]);
      await ready(page, status.count);
      const samplingSeconds = (performance.now() - tick) / 1000;
      await catalog(page, false);
      await page.waitForTimeout(3000);
      const metrics = await page.evaluate(async duration => {
        const frames = [], fps = [], start = performance.now();
        let previous = start, lastSample = start;
        await new Promise(resolve => {
          const frame = now => {
            frames.push(now - previous); previous = now;
            const stage = document.querySelector('.globe-stage');
            if (stage?.dataset.fps && now - lastSample >= 250) {
              fps.push(Number(stage.dataset.fps)); lastSample = now;
            }
            if (now - start < duration) requestAnimationFrame(frame); else resolve();
          };
          requestAnimationFrame(frame);
        });
        const percentile = (values, fraction) => values.sort((a, b) => a - b)[Math.floor((values.length - 1) * fraction)];
        const stage = document.querySelector('.globe-stage'), coverage = document.querySelector('.catalog-coverage');
        return { render_fps_p50: percentile(fps, 0.5), frame_interval_p95_ms: percentile(frames, 0.95),
          loaded: Number(coverage.dataset.loaded), matching: Number(coverage.dataset.matching), displayed: Number(coverage.dataset.displayed),
          sampled_objects: Number(stage.dataset.renderedObjects), gpu_geometries: Number(stage.dataset.gpuGeometries),
          gpu_textures: Number(stage.dataset.gpuTextures), js_heap_bytes: performance.memory?.usedJSHeapSize ?? null,
          user_agent: navigator.userAgent };
      }, seconds * 1000);
      const canvas = await pixels(page);
      assert(canvas.lit > 2000, 'Globe imagery must be nonblank');
      assert(metrics.displayed <= budget && metrics.sampled_objects >= metrics.displayed);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `artifacts/catalog-${viewport.width}-${budget}.png`, fullPage: true });
      report.runs.push({ viewport, budget, first_usable_seconds_at_100_objects: firstUsableSeconds,
        filter_to_sample_seconds: samplingSeconds, ...metrics, renderer: canvas.renderer });
    }
    await catalog(page, true);
    await page.locator('.catalog-filter-controls summary').click();
    for (const sources of [['starlink'], ['oneweb'], ['starlink', 'oneweb'], []]) {
      const tick = performance.now();
      for (const source of status.groups) await page.getByLabel(source.name, { exact: true }).setChecked(sources.includes(source.id));
      const response = await page.request.post(`${url}/api/catalog/search`, { data: { sources, limit: 1 } });
      assert(response.ok());
      const expected = (await response.json()).matching;
      await ready(page, expected);
      assert((await page.locator('.catalog-coverage').innerText()).includes('Selected object') === (sources.length > 0));
      report.workflows.push({ viewport, sources, matching: expected, seconds: (performance.now() - tick) / 1000 });
    }
    await page.getByLabel('Starlink constellation', { exact: true }).check();
    await page.getByLabel('OneWeb constellation', { exact: true }).check();
    await page.getByLabel('Starlink constellation', { exact: true }).uncheck();
    await ready(page, (await (await page.request.post(`${url}/api/catalog/search`, { data: { sources: ['oneweb'], limit: 1 } })).json()).matching);
    await catalog(page, false);
    await page.getByLabel('Playback speed').selectOption('60');
    const before = await pixels(page);
    await page.waitForTimeout(2000);
    assert.notEqual((await pixels(page)).hash, before.hash, 'Playback must move the scene');
    await page.getByRole('button', { name: 'Pause simulation', exact: true }).click();
    await exact(page);
    for (let index = 0; index < 5; index++) await page.getByRole('slider', { name: 'Simulation time', exact: true }).press('ArrowRight');
    await exact(page);
    if (viewport.width < 900) await page.locator('.mobile-object-summary').click();
    await page.getByRole('tab', { name: 'Pass forecast' }).click();
    const forecastResponse = page.waitForResponse(response => response.url().endsWith('/api/passes') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Predict passes', exact: true }).click();
    assert((await forecastResponse).ok(), 'Forecast remains usable after large-catalog filtering and seeks');
    assert.deepEqual(errors, []);
    await context.close();
  }
  await writeFile('artifacts/catalog-browser.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
