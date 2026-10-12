import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: { 'night-ground': 'frontend/src/night-ground.ts', 'night-ground-settings': 'frontend/src/NightGroundSettings.tsx' },
  outdir: 'artifacts', bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'lucide-react'] });
const { DEFAULT_NIGHT_GROUND_CLARITY, nightGroundClarity, nightGroundParameters, NIGHT_GROUND_GLSL } = await import('../artifacts/night-ground.js');
const { NightGroundSettings } = await import('../artifacts/night-ground-settings.js');

assert.equal(DEFAULT_NIGHT_GROUND_CLARITY, 0.5);
for (const value of [undefined, null, NaN, Infinity, '0.8', {}, true]) assert.equal(nightGroundClarity(value), 0.5);
assert.equal(nightGroundClarity(-1), 0); assert.equal(nightGroundClarity(3), 1);
assert.equal(nightGroundClarity(0), 0); assert.equal(nightGroundClarity(0.87), 0.87);
let previous = 0;
for (let percent = 0; percent <= 100; percent++) {
  const params = nightGroundParameters(percent / 100);
  assert(params.ambient >= 0.015 && params.ambient <= 0.2151 && params.gamma >= 0.7 && params.gamma <= 1);
  const darkLand = Math.pow(0.01, params.gamma) * params.ambient;
  assert(darkLand >= previous, 'Increasing clarity monotonically reveals dark surface tones'); previous = darkLand;
  assert.equal(Math.pow(0, params.gamma) * params.ambient, 0, 'Black texels are not turned into a gray haze');
}
// Numerical reference for the shader's hemisphere mask, not a GPU rendering check.
const smoothstep = (start, end, value) => { const t = Math.min(1, Math.max(0, (value - start) / (end - start))); return t * t * (3 - 2 * t); };
function sample(day, city, facing, clarity, terrainDelta = 0) {
  const params = nightGroundParameters(clarity);
  const mask = 1 - smoothstep(-0.45, -0.15, facing);
  const contrast = Math.min(1.2, Math.max(0.8, 1 + terrainDelta * params.relief));
  const ground = day * 0.085 * (1 - mask) + Math.pow(day, params.gamma) * params.ambient * contrast * mask;
  return ground + city * 1.8;
}
for (const facing of [-0.15, -0.12, 0, 0.2, 1]) assert.equal(sample(0.15, 0.01, facing, 0), sample(0.15, 0.01, facing, 1), 'Twilight/day-side night contribution is unchanged');
assert(sample(0.05, 0, -1, 1) > sample(0.05, 0, -1, 0));
assert(sample(0.05, 0, -1, 1, 0.1) > sample(0.05, 0, -1, 1, -0.1), 'Night terrain retains contrast without solar illumination');
for (const clarity of [0, 0.5, 1]) assert(Math.abs(sample(0.05, 0.1, -1, clarity) - sample(0.05, 0, -1, clarity) - 0.18) < 1e-12, 'City-light contribution remains independent');
assert(NIGHT_GROUND_GLSL.includes('smoothstep(-0.45,-0.15,facing)') && NIGHT_GROUND_GLSL.includes('return mix(day*0.085'));
assert(!NIGHT_GROUND_GLSL.includes('nightMap') && !NIGHT_GROUND_GLSL.includes('texture2D'), 'Ground adjustment does not modify city lights or blur/re-sample textures');
const settings = renderToStaticMarkup(React.createElement(NightGroundSettings, { value: undefined, onChange: () => {} }));
assert(settings.includes('Night ground clarity') && settings.includes('type="range"') && settings.includes('value="50"'));
assert(settings.includes('min="0"') && settings.includes('max="100"') && settings.includes('Reset night ground clarity'));
const disabled = renderToStaticMarkup(React.createElement(NightGroundSettings, { value: 0.9, disabled: true, onChange: () => {} }));
assert(disabled.includes('90%') && disabled.includes('disabled=""'));
const globe = await readFile('frontend/src/Globe.tsx', 'utf8');
assert(globe.includes('vec3 darkness=ground+night*1.8;'));
assert(globe.includes('float light=smoothstep(-0.12,0.2,facing);'));
assert(globe.includes('mix(day,surface,lighting)'));
const app = await readFile('frontend/src/App.tsx', 'utf8');
assert(app.includes('value={preferences.nightGroundClarity}') && app.includes('...previous, nightGroundClarity'));
console.log('Passed clarity defaults/clamping, tonal lift, preserved blacks, twilight/city-light invariants, night terrain contrast, slider rendering, disabled state, and preference wiring. GPU output requires browser verification.');
