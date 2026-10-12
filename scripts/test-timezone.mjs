import assert from 'node:assert/strict';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: { 'timezone': 'frontend/src/timezone.ts', 'timezone-context': 'frontend/src/TimezoneContext.tsx',
  'timezone-settings': 'frontend/src/TimezoneSettings.tsx', 'local-date-input': 'frontend/src/LocalDateTimeInput.tsx' },
  outdir: 'artifacts', bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'lucide-react'] });
const { validTimezone, safeTimezone, timezoneOptions, formatTime, formatDate, timezoneLabel, localDateTime, resolveLocalTime, localDay } = await import('../artifacts/timezone.js');
const { TimezoneProvider, useTimezone } = await import('../artifacts/timezone-context.js');
const { TimezoneSettings } = await import('../artifacts/timezone-settings.js');
const { LocalDateTimeInput } = await import('../artifacts/local-date-input.js');

assert.equal(safeTimezone(undefined), 'UTC'); assert.equal(safeTimezone('not-a-zone'), 'UTC');
assert(!validTimezone('+05:30')); assert(validTimezone('America/New_York'));
assert(timezoneOptions().includes('UTC'));
const instant = Date.parse('2026-10-12T00:15:30.123Z');
assert.equal(formatTime(instant), '00:15:30');
assert.equal(formatDate(instant, 'America/New_York'), '11 Oct 2026');
assert.equal(formatTime(instant, 'America/New_York'), '20:15:30');
assert.equal(localDateTime(instant, 'Asia/Kathmandu'), '2026-10-12T06:00');
assert.equal(formatTime(instant, 'Asia/Kolkata'), '05:45:30');
assert(timezoneLabel(instant, 'Asia/Kathmandu').includes('+5:45'));
assert.equal(new Date(instant).toISOString(), '2026-10-12T00:15:30.123Z', 'Formatting never changes the UTC instant');

const newYork = 'America/New_York';
const gap = resolveLocalTime('2026-03-08T02:30', newYork);
assert(gap.error.includes('does not exist') && gap.choices.length === 0);
const fold = resolveLocalTime('2026-11-01T01:30', newYork);
assert.equal(fold.choices.length, 2);
assert.equal(new Date(fold.choices[0].instant).toISOString(), '2026-11-01T05:30:00.000Z');
assert.equal(new Date(fold.choices[1].instant).toISOString(), '2026-11-01T06:30:00.000Z');
assert.notEqual(fold.choices[0].label, fold.choices[1].label);
assert.equal(resolveLocalTime('2026-02-30T12:00', 'UTC').choices.length, 0);
assert.equal(resolveLocalTime('2026-10-12T06:00', 'Asia/Kathmandu').choices[0].instant, Date.parse('2026-10-12T00:15:00Z'));
for (const [value, zone, hours] of [['2026-03-08T12:00:00Z', newYork, 23], ['2026-11-01T12:00:00Z', newYork, 25],
  ['2026-10-12T12:00:00Z', 'UTC', 24], ['2026-10-12T12:00:00Z', 'Asia/Kathmandu', 24],
  ['2026-10-04T12:00:00Z', 'Australia/Lord_Howe', 23.5]]) {
  const day = localDay(Date.parse(value), zone);
  assert.equal(day.seconds, hours * 3600);
  assert(Date.parse(value) >= day.start && Date.parse(value) < day.end);
  assert.equal(day.ticks.length, 5);
  assert.equal(day.ticks.at(-1).timestamp, day.end);
}
const midnightGap = localDay(Date.parse('2018-11-04T12:00:00Z'), 'America/Sao_Paulo');
assert.equal(midnightGap.seconds, 23 * 3600); assert.equal(localDateTime(midnightGap.start, 'America/Sao_Paulo'), '2018-11-04T01:00');
const input = renderToStaticMarkup(React.createElement(LocalDateTimeInput, { instant, zone: newYork, label: 'Local date', onChange: () => {} }));
assert(input.includes('value="2026-10-11T20:15"'));
const settings = renderToStaticMarkup(React.createElement(TimezoneSettings));
assert(settings.includes('value="UTC"') && settings.includes('Use browser timezone') && settings.includes('Reset timezone to UTC'));
function Probe() { const context = useTimezone(); return React.createElement('span', { 'data-zone': context.zone }, context.time(instant)); }
globalThis.localStorage = { getItem: () => '"America/New_York"' };
const restored = renderToStaticMarkup(React.createElement(TimezoneProvider, {}, React.createElement(Probe)));
assert(restored.includes('data-zone="America/New_York"') && restored.includes('20:15:30'));
globalThis.localStorage = { getItem: () => '{invalid' };
assert(renderToStaticMarkup(React.createElement(TimezoneProvider, {}, React.createElement(Probe))).includes('data-zone="UTC"'));
delete globalThis.localStorage;
console.log('Passed UTC defaults, timezone validation, midnight/half-hour offsets, local conversion, DST gaps/folds, 23/25/23.5-hour days, skipped midnight, settings, and local date-entry rendering.');
