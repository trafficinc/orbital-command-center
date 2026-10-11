import assert from 'node:assert/strict';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: ['frontend/src/BundledData.tsx'], outfile: 'artifacts/bundled-data.js',
  bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'lucide-react'] });
const { BundledData } = await import('../artifacts/bundled-data.js');
const fixture = { enabled: true, token: 'secret-not-for-display', updating: false, last_error: null,
  updated_at: '2030-01-01T00:00:00Z', downloaded_at: '2026-10-11T13:54:29Z', downloads: {}, revision: 'abc' };
const render = (bundle, busy = false, error = '') => renderToStaticMarkup(React.createElement(BundledData,
  { bundle, busy, error, onUpdate: () => {} }));
assert.equal(render(undefined), '');
const enabled = render(fixture);
assert(enabled.includes('Update bundled data'));
assert(enabled.includes('Bundled acquisition') && enabled.includes('Last bundle saved'));
assert(!enabled.includes(fixture.token), 'Capability token must not appear in visible markup');
assert(!render({ ...fixture, enabled: false }).includes('Update bundled data'));
for (const html of [render({ ...fixture, updating: true }), render(fixture, true)]) {
  assert(html.includes('disabled=""'));
  assert(html.includes('Updating bundled data'));
}
assert(render({ ...fixture, last_error: 'Validation failed' }).includes('role="alert"'));
assert(render(fixture, false, 'Request failed').includes('Request failed'));
console.log('Passed bundled-data enabled/disabled, pending, saved, error, and acquisition timestamp UI checks.');
