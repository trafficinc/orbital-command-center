import assert from 'node:assert/strict';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: { 'catalog-filters': 'frontend/src/catalog-filters.ts', 'catalog-controls': 'frontend/src/CatalogFilters.tsx',
  'catalog-results': 'frontend/src/CatalogResults.tsx', 'catalog-coverage': 'frontend/src/CatalogCoverage.tsx' }, outdir: 'artifacts', bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'lucide-react'] });
const { DEFAULT_FILTERS, filterRequest, virtualWindow } = await import('../artifacts/catalog-filters.js');
const { CatalogFilters } = await import('../artifacts/catalog-controls.js');
const { CatalogResults, CatalogPagination } = await import('../artifacts/catalog-results.js');
const { CatalogCoverage, sampledCoverage, validDisplayBudget } = await import('../artifacts/catalog-coverage.js');
const request = filterRequest({ ...DEFAULT_FILTERS, inclination_min: '10', object_types: ['payload'], purposes: ['science', 'unknown'] }, 'ISS', [], Date.parse('2026-10-12T00:00:00Z'));
assert.equal(request.inclination_min, 10); assert.equal(request.period_min, null); assert.deepEqual(request.ids, []);
assert.equal(filterRequest(DEFAULT_FILTERS, '', null, null).as_of, null, 'Unrestricted catalogs do not reset pagination on clock ticks');
assert.deepEqual(virtualWindow(0, 0, 400, 68), { start: 0, end: 0, before: 0, after: 0 });
const window = virtualWindow(100000, 68000, 680, 68);
assert.equal(window.start, 996); assert.equal(window.end, 1014);
assert.equal(window.before + (window.end - window.start) * 68 + window.after, 6800000);
const controls = renderToStaticMarkup(React.createElement(CatalogFilters, { filters: DEFAULT_FILTERS, onChange: () => {}, groups: [
  { id: 'fixture', name: 'Custom source', color: '#ff6688' }], query: '', clearQuery: () => {} }));
for (const label of ['Object type', 'Rocket body', 'Debris', 'Purpose', 'Communications', 'Science', 'Unknown', 'Custom source', 'Maximum element age']) assert(controls.includes(label));
const rows = Array.from({ length: 200 }, (_, index) => ({ satellite_id: String(index + 1), name: `Object ${index}`, group: 'fixture',
  element_epoch: '2026-10-12T00:00:00Z', inclination_deg: 50, period_minutes: 95, object_type: 'payload', purposes: ['science', 'crewed_station'], source_ids: ['fixture'] }));
const page = { revision: 'r1', catalog_revision: 'q1', matching: 100000, total: 100000, offset: 0, satellites: rows, next_cursor: 'cursor' };
for (const table of [false, true]) {
  const html = renderToStaticMarkup(React.createElement(CatalogResults, { rows, page, table, selected: '1', favorites: [], names: { fixture: 'Fixture' },
    colors: { fixture: '#ff6688' }, onSelect: () => {}, onFavorite: () => {} }));
  const rendered = (html.match(/aria-pressed=/g) || []).length || (html.match(/aria-rowindex=/g) || []).length;
  assert(rendered < 25 && rendered > 0, 'Only the viewport and overscan are rendered');
  assert(!html.includes('NaN'));
  if (table) assert(html.includes('Science, Crewed station'));
}
const pagination = renderToStaticMarkup(React.createElement(CatalogPagination, { page, busy: false, previous: () => {}, next: () => {}, hasPrevious: false }));
assert(pagination.includes('1-200 / 100000'));
assert.equal(validDisplayBudget(10000), 10000);
for (const invalid of [NaN, -1, 0, 100000, '5000', null]) assert.equal(validDisplayBudget(invalid), 2000);
const display = { ...page, satellites: rows.slice(0, 2), displayed: 2, truncated: true };
const sample = { revision: 'r1', start_utc: '2026-10-12T00:00:00Z', end_utc: '2026-10-12T00:03:00Z',
  objects: [{ satellite_id: '1' }, { satellite_id: 'pinned' }], errors: [{ satellite_id: '2', error: 'Unavailable' }] };
const counts = sampledCoverage(display, sample, Date.parse(sample.start_utc), 'r1');
assert.deepEqual(counts, { displayed: 1, failed: 1, sampling: false }, 'Pinned objects and failed propagation do not inflate displayed counts');
assert.deepEqual(sampledCoverage(display, sample, Date.parse(sample.start_utc), 'r2'),
  { displayed: 0, failed: 0, sampling: true }, 'Old revisions cannot count as displayed');
assert.equal(sampledCoverage(display, sample, Date.parse(sample.end_utc) + 1, 'r1').displayed, 0);
assert.equal(sampledCoverage(null, sample, Date.parse(sample.start_utc), 'r1').sampling, true);
const summary = renderToStaticMarkup(React.createElement(CatalogCoverage, { loaded: 12130, matching: 11125,
  ...counts, budget: 2000, pinned: true, truncated: true, onBudget: () => {} }));
for (const text of ['Loaded', 'Matching', 'Displayed', 'Globe object budget', 'Limited to 2,000', '1 unavailable', '+ Selected object']) assert(summary.includes(text));
console.log('Passed classification controls, numeric/Unknown filters, query clock handling, 100000-row virtual geometry, table/list bounds, purpose display, and pagination rendering.');
