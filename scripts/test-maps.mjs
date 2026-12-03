import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { build } from 'esbuild';
import * as THREE from 'three';

await build({ entryPoints: ['frontend/src/offline-maps.ts'], outfile: 'artifacts/offline-maps.js',
  bundle: true, platform: 'node', format: 'esm', external: ['three'] });
const { parseMapManifest, parseTerrain, tileGeometry, mapCandidates, OfflineMapLayer } = await import('../artifacts/offline-maps.js');
const raw = JSON.parse(await readFile('frontend/public/assets/maps/manifest.json', 'utf8'));
const manifest = parseMapManifest(raw);
assert(manifest.tiles.some(tile => tile.level === 0) && manifest.tiles.some(tile => tile.terrain));
assert.deepEqual(manifest.regions, ['north-america', 'europe']);
for (const invalid of [null, { ...raw, version: 2 }, { ...raw, projection: 'EPSG:3857' },
  { ...raw, tiles: [{ ...raw.tiles[0], image: 'https://external.test/tile.jpg' }] },
  { ...raw, tiles: [{ ...raw.tiles[0], image: '../secret.jpg' }] },
  { ...raw, tiles: [raw.tiles[0], raw.tiles[0]] },
  { ...raw, tiles: [{ ...raw.tiles[0], bounds: [170, -10, -170, 10] }] }]) assert.throws(() => parseMapManifest(invalid));
assert.throws(() => parseTerrain({ size: 2, heights_m: [NaN, 0, 0, 0] }));
assert.throws(() => parseTerrain({ size: 2, heights_m: [0] }));
const heights = Array(25).fill(0); heights[12] = 4000;
const terrain = parseTerrain({ size: 5, heights_m: heights });
const tile = { id: 'test', bounds: [-10, 30, 10, 50], image: 'test.jpg', width: 1350, level: 1 };
const flat = tileGeometry(tile, terrain, false), raised = tileGeometry(tile, terrain, true);
const position = index => new THREE.Vector3().fromBufferAttribute(raised.getAttribute('position'), index);
assert(Math.abs(position(12).length() - (1.00003 + 4000 / 6378137)) < 1e-7, 'Heights use meters at true scale');
assert(Math.abs(new THREE.Vector3().fromBufferAttribute(flat.getAttribute('position'), 12).length() - 1.00003) < 1e-7);
assert.deepEqual(Array.from(raised.getAttribute('localUv').array).slice(0, 2), [0, 1], 'Image north stays at top');
assert(Math.abs(raised.getAttribute('uv').getX(0) - 170 / 360) < 1e-7);
assert(Math.abs(raised.getAttribute('uv').getY(0) - 140 / 180) < 1e-7);
assert(position(12).x > 0 && position(12).y > 0 && Math.abs(position(12).z) < 1e-7, 'Greenwich maps to +X');
flat.dispose(); raised.dispose();
function cameraAt(lat, lon, radius) {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 150);
  camera.position.set(Math.cos(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180), Math.sin(lat * Math.PI / 180),
    -Math.cos(lat * Math.PI / 180) * Math.sin(lon * Math.PI / 180)).multiplyScalar(radius);
  camera.lookAt(0, 0, 0); camera.updateProjectionMatrix(); return camera;
}
for (const [lat, lon] of [[39, -98], [58, -105], [49, 9], [65, -150], [21, -157]]) {
  const selected = mapCandidates(manifest.tiles, cameraAt(lat, lon, 1.18), 12, 4096);
  assert(selected.some(tile => tile.level === 1), `Regional coverage at ${lat},${lon}`);
  assert(selected.length <= 12);
  assert(!selected.some(tile => tile.bounds[0] > lon + 45 || tile.bounds[2] < lon - 45));
}
assert.equal(mapCandidates(manifest.tiles, cameraAt(40, -100, 1.2), 12, 1024).length, 0, 'Respect GPU texture limits');
for (const entry of manifest.tiles) {
  const bytes = await readFile('frontend/public/assets/maps/' + entry.image);
  assert.equal(bytes.readUInt16BE(0), 0xffd8);
  if (entry.terrain) parseTerrain(JSON.parse(await readFile('frontend/public/assets/maps/' + entry.terrain, 'utf8')));
}
assert((await stat('frontend/public/assets/maps/ATTRIBUTION.txt')).size > 1000);
const base = new THREE.ShaderMaterial({ uniforms: { dayMap: { value: new THREE.Texture() } } });
const jobs = [], freed = [];
const layer = new OfflineMapLayer(manifest, base, 8, 4096, url => new Promise((resolve, reject) => {
  jobs.push({ url, reject, resolve: () => { const texture = new THREE.Texture(); texture.addEventListener('dispose', () => freed.push(url)); resolve(texture); } });
}), async () => terrain);
const camera = cameraAt(39, -98, 1.18);
const settle = () => new Promise(resolve => setImmediate(resolve));
layer.update(camera, 'high', true, true); layer.update(camera, 'high', true, true);
assert.equal(jobs.length, 2, 'Bound concurrent image loads');
jobs.forEach(job => job.resolve()); await settle(); assert.equal(layer.stats.loaded, 2);
assert.equal(layer.stats.terrain, 2);
layer.update(camera, 'low', true, true); assert.equal(layer.stats.loaded, 0); assert.equal(freed.length, 2);
layer.update(camera, 'high', true, false); jobs.slice(2).forEach(job => job.reject(new Error('Missing image'))); await settle();
assert.equal(layer.stats.failed, 2); layer.update(camera, 'high', true, false);
assert.equal(jobs.length, 6, 'Failed tile is skipped while remaining tiles may load');
layer.dispose(); jobs.slice(4).forEach(job => job.resolve()); await settle();
assert.equal(layer.stats.loaded, 0); assert.equal(freed.length, 4, 'Late loads are disposed after unmount');
base.dispose();
console.log('Passed real offline coverage/assets, georeferencing, true-scale elevation, invalid packs, GPU limits, bounded loads, fallback, and disposal.');
