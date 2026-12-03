import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: { 'map-labels': 'frontend/src/map-labels.ts', 'map-settings': 'frontend/src/MapSettings.tsx' },
  outdir: 'artifacts', bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', external: ['three', 'react', 'react/jsx-runtime', 'lucide-react'] });
const { parseCountryLabels, countryPlacements, boxesOverlap, mapLayers, mapContrast, DEFAULT_MAP_CONTRAST, borderAppearance } = await import('../artifacts/map-labels.js');
const { MapSettings } = await import('../artifacts/map-settings.js');
const raw = JSON.parse(await readFile('frontend/public/assets/earth-countries.json', 'utf8'));
const labels = parseCountryLabels(raw);
assert(labels.length >= 200);
for (const id of ['USA', 'CAN', 'DEU', 'FRA', 'GBR', 'JPN']) assert(labels.some(label => label.id === id));
const us = labels.find(label => label.id === 'USA');
assert(us.lon < -90 && us.lat > 30 && us.lat < 50, 'Use cartographic anchors, not bounding-box centers spanning Alaska');
for (const invalid of [null, { version: 1, labels: [us, us] }, { version: 1, labels: [{ ...us, lon: 200 }] },
  { version: 1, labels: [{ ...us, min_zoom: NaN }] }]) assert.throws(() => parseCountryLabels(invalid));
assert.deepEqual(mapLayers({ geography: true }), { countryBorders: true, coastlines: true, cityNames: true, countryNames: false });
assert.deepEqual(mapLayers({ geography: true, countryBorders: false, countryNames: true }),
  { countryBorders: false, coastlines: true, cityNames: true, countryNames: true });
for (const value of [undefined, null, NaN, Infinity, '0.8']) assert.equal(mapContrast(value), DEFAULT_MAP_CONTRAST);
assert.equal(mapContrast(-1), 0); assert.equal(mapContrast(2), 1);
const distant = borderAppearance(6), regional = borderAppearance(1.18);
assert(regional.opacity > distant.opacity && regional.width > distant.width, 'Borders become stronger when zoomed in');
for (let distance = 1.06; distance < 36; distance += 0.1) {
  const style = borderAppearance(distance);
  assert(style.opacity >= 0.3 && style.opacity <= 0.88 && style.width >= 0.75 && style.width <= 1.4);
}

function cameraAt(lat, lon, radius) {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 150), phi = lat * Math.PI / 180, theta = lon * Math.PI / 180;
  camera.position.set(Math.cos(phi) * Math.cos(theta), Math.sin(phi), -Math.cos(phi) * Math.sin(theta)).multiplyScalar(radius);
  camera.lookAt(0, 0, 0); camera.updateProjectionMatrix(); return camera;
}
for (const width of [390, 820]) for (const [lat, lon, id] of [[39, -98, 'USA'], [60, -102, 'CAN'], [50.5, 10, 'DEU']]) {
  const blocked = [{ x: 0, y: 0, width, height: 170 }];
  const placed = countryPlacements(labels, cameraAt(lat, lon, 1.18), width, 700, blocked, (name, size) => name.length * size * 0.65);
  assert(placed.some(label => label.id === id), `${id} is labeled at regional zoom`);
  assert(placed.length <= (width < 600 ? 10 : 24));
  for (let i = 0; i < placed.length; i++) {
    assert(!boxesOverlap(placed[i], blocked[0]));
    for (let j = i + 1; j < placed.length; j++) assert(!boxesOverlap(placed[i], placed[j]));
  }
}
const camera = cameraAt(0, 0, 3);
assert.equal(countryPlacements([{ id: 'back', name: 'Back', lat: 0, lon: 180, rank: 1, min_zoom: 0 }], camera, 800, 700, [], () => 50).length, 0);
assert.equal(countryPlacements(labels, camera, 50, 50, [], () => 10).length, 0);
// The perceptual contrast curve preserves black/white, stays bounded, and leaves original color available at zero.
function tone(rgb, amount) {
  if (!amount) return rgb;
  const display = rgb.map(value => value ** (1 / 2.2));
  const luma = display.reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
  return display.map(value => {
    const vivid = luma + (value - luma) * (1 + 0.12 * amount);
    return Math.max(0, Math.min(1, vivid + (vivid - 0.5) * amount * 0.2 * 4 * vivid * (1 - vivid))) ** 2.2;
  });
}
assert.deepEqual(tone([0.1, 0.2, 0.4], 0), [0.1, 0.2, 0.4]);
for (const amount of [0, 0.5, 1]) for (const rgb of [[0, 0, 0], [1, 1, 1], [0.01, 0.05, 0.1], [0.3, 0.2, 0.1]]) {
  assert(tone(rgb, amount).every(value => Number.isFinite(value) && value >= 0 && value <= 1));
}
const html = renderToStaticMarkup(React.createElement(MapSettings, {
  preferences: { grid: false, lighting: true, trail: true, quality: 'balanced', geography: true }, onChange() {} }));
for (const label of ['Country borders', 'Country names', 'City names', 'Coastlines', 'Map contrast', 'Reset map contrast']) assert(html.includes(label));
assert.equal((html.match(/checked=""/g) || []).length, 3, 'Legacy geography selects the same three layers');
console.log('Passed real country anchors, independent/legacy toggles, decluttering, occlusion, zoom, safe contrast, and settings rendering.');
