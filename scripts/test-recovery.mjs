import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: ['frontend/src/AppErrorBoundary.tsx'], outfile: 'artifacts/app-recovery.js',
  bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'lucide-react'] });
const { AppErrorBoundary, AppRecovery, DISPLAY_STORAGE_KEYS, resetDisplaySettings, errorMessage } = await import('../artifacts/app-recovery.js');

const boundary = new AppErrorBoundary({ children: React.createElement('span', {}, 'Healthy app') });
assert.equal(renderToStaticMarkup(boundary.render()), '<span>Healthy app</span>');
const message = '<img src=x onerror="alert(1)"> unexpected display error';
boundary.state = AppErrorBoundary.getDerivedStateFromError(new Error(message));
const markup = renderToStaticMarkup(boundary.render());
assert(markup.includes('role="alert"') && markup.includes('The app encountered an error'));
assert(markup.includes('Reload app') && markup.includes('Reset display settings'));
assert(markup.includes('Error details') && markup.includes('&lt;img'));
assert(!markup.includes('<img'), 'Error messages are escaped, never injected as markup');
assert(!markup.includes('Reset and reload'), 'Preference reset requires confirmation');
assert.equal(errorMessage(null), 'An unexpected error occurred.');
assert.equal(errorMessage({}), 'An unexpected error occurred.');
assert.equal(errorMessage('Thrown string'), 'Thrown string');
assert.equal(errorMessage(new Error('x'.repeat(5000))).length, 2000);
assert(AppErrorBoundary.getDerivedStateFromError(null).failed, 'Even a null thrown value activates recovery');
const original = console.error, calls = [];
try {
  console.error = (...args) => calls.push(args);
  boundary.componentDidCatch(new Error('Fixture'), { componentStack: 'Fixture component stack' });
} finally { console.error = original; }
assert.equal(calls.length, 1); assert(calls[0].includes('Fixture component stack'));
const values = new Map([...DISPLAY_STORAGE_KEYS.map(key => [key, 'fixture']), ['orbital-favorites', '["25544"]'], ['orbital-observer', '{"name":"Home"}'], ['unrelated-key', 'retained']]);
const removed = [];
resetDisplaySettings({ removeItem: key => { removed.push(key); values.delete(key); } });
assert.deepEqual(removed, [...DISPLAY_STORAGE_KEYS]);
assert.equal(values.get('orbital-favorites'), '["25544"]'); assert.equal(values.get('orbital-observer'), '{"name":"Home"}');
assert.equal(values.get('unrelated-key'), 'retained');
assert.throws(() => resetDisplaySettings({ removeItem: () => { throw new Error('Storage blocked'); } }), /Storage blocked/);
assert(renderToStaticMarkup(React.createElement(AppRecovery, { message: 'Fixture' })).includes('tabindex="-1"'));
const entry = await readFile('frontend/src/main.tsx', 'utf8');
assert(entry.includes('<AppErrorBoundary><TimezoneProvider><App /></TimezoneProvider></AppErrorBoundary>'), 'Boundary surrounds the app and its timezone provider');
console.log('Passed healthy/recovery rendering, escaped and bounded diagnostics, null errors, console reporting, targeted preference reset, storage denial, and root coverage.');
