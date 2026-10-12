import assert from 'node:assert/strict';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: { 'catalog-filters': 'frontend/src/catalog-filters.ts', 'catalog-controls': 'frontend/src/CatalogFilters.tsx',
  'catalog-results': 'frontend/src/CatalogResults.tsx' }, outdir: 'artifacts', bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'lucide-react'] });
const { DEFAULT_FILTERS, filterRequest, virtualWindow } = await import('../artifacts/catalog-filters.js');
const { CatalogFilters } = await import('../artifacts/catalog-controls.js');
const { CatalogResults, CatalogPagination } = await import('../artifacts/catalog-results.js');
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
console.log('Passed classification controls, numeric/Unknown filters, query clock handling, 100000-row virtual geometry, table/list bounds, purpose display, and pagination rendering.');
