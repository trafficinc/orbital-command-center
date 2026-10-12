import assert from 'node:assert/strict';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: ['frontend/src/App.tsx'], outfile: 'artifacts/startup-app.js',
  bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'lucide-react', 'three', 'three/*'] });
const { App } = await import('../artifacts/startup-app.js');
const markup = renderToStaticMarkup(React.createElement(App));
assert(markup.includes('Display settings'));
assert(markup.includes('data-timezone="UTC"'));
console.log('Passed app startup before status and catalog data are available.');
