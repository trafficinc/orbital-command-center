import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: {
  'forecast-helpers': 'frontend/src/forecast.ts', 'forecast-results': 'frontend/src/ForecastResults.tsx',
}, outdir: 'artifacts', bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
external: ['react', 'react/jsx-runtime', 'lucide-react'], define: { 'process.env.NODE_ENV': '"production"' } });
const { forecastEntries, forecastCalendar, formatDuration, skyPoint } = await import('../artifacts/forecast-helpers.js');
const { ForecastResults } = await import('../artifacts/forecast-results.js');
const python = process.env.PYTHON_BIN || (existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3');
const fixture = spawnSync(python, ['-c', `
import json
from pathlib import Path
from datetime import datetime, timezone
from backend.orbits import OrbitCatalog
catalog = OrbitCatalog(Path('backend/data/demo.tle'))
args = ('25544', 40.7128, -74.006, datetime(2014, 1, 23, tzinfo=timezone.utc))
print(json.dumps({'all': catalog.passes(*args), 'viewing': catalog.passes(*args, visibility_mode='potentially_visible')}))
`], { encoding: 'utf8', timeout: 30000, maxBuffer: 10_000_000 });
assert.equal(fixture.status, 0, fixture.stderr);
const { all, viewing } = JSON.parse(fixture.stdout);
const entries = forecastEntries(viewing);
assert.equal(entries.length, viewing.viewing_window_count);
assert.equal(forecastEntries(all).length, all.geometric_pass_count);
assert(entries.length > 0);
assert.notEqual(entries[0].interval.start_utc, entries[0].pass.rise_utc, 'Fixture must contain a partial viewing window');
const unfolded = forecastCalendar(viewing, 'ISS', 'New York', '2026-10-11T00:00:00Z').replace(/\r\n /g, '');
const calendarTime = value => new Date(value).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
assert(unfolded.includes(`DTSTART:${calendarTime(entries[0].interval.start_utc)}`));
assert(unfolded.includes(`DTEND:${calendarTime(entries[0].interval.end_utc)}`));
assert(unfolded.includes('SUMMARY:ISS viewing opportunity'));
assert(unfolded.includes('Brightness and weather are not evaluated.'));
assert.equal((unfolded.match(/BEGIN:VEVENT/g) || []).length, entries.length);
const geometricCalendar = forecastCalendar(all, 'ISS', 'New York').replace(/\r\n /g, '');
assert(geometricCalendar.includes(`DTSTART:${calendarTime(all.passes[0].rise_utc)}`));
assert(geometricCalendar.includes('SUMMARY:ISS geometric pass'));
const window = entries[0].window;
const multi = { ...viewing, passes: [{ ...entries[0].pass, viewing_windows: [window, {
  ...window, start_utc: '2014-01-23T11:22:00Z', end_utc: '2014-01-23T11:23:00Z',
}] }] };
assert.equal(forecastEntries(multi).length, 2);
assert.equal((forecastCalendar(multi, 'ISS', 'New York').match(/BEGIN:VEVENT/g) || []).length, 2);
const international = forecastCalendar(viewing, 'ISS ' + '\u4e91'.repeat(50), 'New York; rooftop, north');
for (const line of international.split('\r\n')) assert(Buffer.byteLength(line, 'utf8') <= 75, 'Calendar lines must fold at 75 bytes');
assert(international.replace(/\r\n /g, '').includes('LOCATION:New York\\; rooftop\\, north'));
assert.deepEqual(skyPoint(90, 30), { x: 110, y: 110 });
assert.equal(skyPoint(0, 0).y, 28);
assert.equal(skyPoint(0, 90).x, 192);
assert.equal(formatDuration(200), '3m 20s');
for (const forecast of [all, viewing, { ...viewing, passes: [], viewing_window_count: 0 }]) {
  const html = renderToStaticMarkup(React.createElement(ForecastResults, {
    forecast, observerName: 'New York', onNavigate: () => {}, onGlobe: () => {},
  }));
  assert(!html.includes('NaN'));
  assert(!html.includes('\\u00b0'), 'Angle units must render as degrees');
  if (forecast.passes.length) assert(html.includes('Observer sky path'));
  else assert(html.includes('No viewing opportunities'));
}
console.log('Passed forecast/API rendering, viewing-window exports, calendar formatting, and sky projection checks.');
