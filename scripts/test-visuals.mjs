import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import * as THREE from 'three';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';

await build({ entryPoints: ['frontend/src/globe-visuals.ts'], outfile: 'artifacts/globe-visuals.js',
  bundle: true, platform: 'node', format: 'esm', external: ['three'] });
const { EARTH_RADIUS, earthVector, surfaceVector, globeDragSpeed, markerStyle, worldUnitsPerPixel,
  earthOccludes, footprintRing, observerHorizonRing, splitOrbit, updateOrbitGeometry, geographicSegments, geographicChunks, GLOBE_CITIES } = await import('../artifacts/globe-visuals.js');
const near = (a, b, tolerance = 1e-8) => assert(Math.abs(a - b) < tolerance, `${a} should match ${b}`);
assert.deepEqual(earthVector([EARTH_RADIUS, 0, 0]).toArray(), [1, 0, -0]);
near(surfaceVector(0, 0).distanceTo(new THREE.Vector3(1, 0, 0)), 0);
near(surfaceVector(90, 0).y, 1);
near(surfaceVector(0, 90).z, -1);
assert(markerStyle(2, 100).pixels > markerStyle(6, 100).pixels, 'Close-up points are easier to inspect');
assert(markerStyle(2, 10000).opacity < markerStyle(2, 100).opacity, 'Crowded background points are restrained');
for (const count of [0, 1000, 10000, 100000]) for (const distance of [1.55, 3, 36]) {
  const style = markerStyle(distance, count);
  assert(style.pixels >= 2 && style.pixels <= 6 && style.opacity > 0.5 && style.opacity <= 1);
}
assert.equal(globeDragSpeed(4), 0.6, 'Keep the existing overview drag speed');
assert(globeDragSpeed(1.18) < globeDragSpeed(4) / 10, 'Regional views need finer control');
assert(globeDragSpeed(1.06) < globeDragSpeed(1.18), 'Slow further at the closest zoom');
let lastSpeed = 0;
for (let radius = 1.06; radius <= 36; radius += 0.01) {
  const speed = globeDragSpeed(radius);
  assert(speed > 0 && speed <= 0.6 && speed >= lastSpeed, 'Sensitivity stays bounded and increases smoothly with distance');
  assert(speed - lastSpeed < 0.015 || lastSpeed === 0, 'No zoom sensitivity jumps');
  lastSpeed = speed;
}
near(worldUnitsPerPixel(6, 40, 1000), 2 * worldUnitsPerPixel(3, 40, 1000));
const camera = new THREE.Vector3(3, 0, 0);
assert(!earthOccludes(new THREE.Vector3(1.1, 0, 0), camera));
assert(earthOccludes(new THREE.Vector3(-1.1, 0, 0), camera));
assert(!earthOccludes(new THREE.Vector3(-2, 4, 0), camera), 'Elevated points beyond the limb can be visible');
assert(!earthOccludes(camera, camera));

for (const direction of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 2, 3).normalize()]) {
  const radius = 1.07, satellite = direction.clone().multiplyScalar(radius);
  const footprint = footprintRing(satellite);
  assert.equal(footprint.length, 129); near(footprint[0].distanceTo(footprint.at(-1)), 0);
  for (const raised of footprint) {
    const ground = raised.clone().divideScalar(1.004);
    near(ground.length(), 1);
    near(satellite.clone().sub(ground).dot(ground), 0, 1e-7, 'Footprint edge is tangent to Earth');
  }
  const horizon = observerHorizonRing(direction, radius, 1000);
  for (const point of horizon) {
    near(point.length(), radius);
    near(point.dot(direction), 1 + 1000 / (EARTH_RADIUS * 1000));
  }
}
assert.equal(footprintRing(new THREE.Vector3(0.5, 0, 0)).length, 0);
assert.equal(observerHorizonRing(new THREE.Vector3(1, 0, 0), 0.9).length, 0);

const start = Date.parse('2026-10-12T00:00:00Z');
const track = { satellite_id: '25544', revision: 'fixture', ecef_km: [[7000, 0, 0], [6900, 700, 0], [6700, 1400, 0]],
  timestamps: [0, 10000, 20000].map(offset => new Date(start + offset).toISOString()), sunlit: [true, true, false] };
const split = splitOrbit(track, start + 5000);
assert(split.covered); assert.equal(split.past.positions.length, 6); assert.equal(split.future.positions.length, 9);
assert.deepEqual(split.past.positions.slice(-3), split.future.positions.slice(0, 3), 'Past/future join at the interpolated clock position');
near(split.past.positions.at(-3), 6950 / EARTH_RADIUS);
assert(split.arrows.length > 0 && split.arrows.length <= 6);
assert(split.arrows.every(arrow => arrow.direction.dot(earthVector(track.ecef_km[2]).sub(earthVector(track.ecef_km[0]))) > 0), 'Arrows follow increasing timestamps');
assert(!splitOrbit(track, start - 1).covered && !splitOrbit(track, start + 20001).covered);
assert.equal(splitOrbit(track, start + 20000).future.positions.length, 0);
const geometry = new LineGeometry();
let released = 0; geometry.addEventListener('dispose', () => released++);
updateOrbitGeometry(geometry, split.future);
const positionBuffer = geometry.getAttribute('instanceStart');
updateOrbitGeometry(geometry, splitOrbit(track, start + 6000).future);
assert.equal(geometry.getAttribute('instanceStart'), positionBuffer, 'Same-length paths reuse their GPU buffers');
near(positionBuffer.getX(0), 6940 / EARTH_RADIUS, 1e-7);
updateOrbitGeometry(geometry, split.past);
assert.equal(released, 2, 'Changed path lengths release previous buffers before replacement');
geometry.dispose();
const many = { ...track, timestamps: Array.from({ length: 181 }, (_, i) => new Date(start + i * 1000).toISOString()),
  ecef_km: Array.from({ length: 181 }, (_, i) => [7000, i, 0]), sunlit: null };
assert(splitOrbit(many, start).arrows.length <= 6);

for (const path of ['earth-borders.geojson', 'earth-coastlines.geojson']) {
  const data = JSON.parse(await readFile(`frontend/public/assets/${path}`, 'utf8'));
  const vertices = geographicSegments(data);
  assert(vertices.length > 1000 && vertices.length % 6 === 0);
  const chunks = geographicChunks(vertices);
  assert(chunks.length > 10 && chunks.length <= 288);
  assert.equal(chunks.reduce((sum, chunk) => sum + chunk.length, 0), vertices.length, 'Culling preserves every boundary segment');
  assert(chunks.every(chunk => chunk.length % 6 === 0));
  for (let i = 0; i < vertices.length; i += 3) near(Math.hypot(...vertices.slice(i, i + 3)), 1.004, 1e-6);
}
const dateline = geographicSegments({ type: 'FeatureCollection', features: [{ geometry: { type: 'LineString', coordinates: [[179, 0], [-179, 0]] } }] });
assert(dateline.length < 100, 'Dateline crossing uses the short spherical arc');
const antipodes = geographicSegments({ type: 'FeatureCollection', features: [{ geometry: { type: 'LineString', coordinates: [[0, 0], [180, 0]] } }] });
assert(antipodes.every(Number.isFinite));
assert.throws(() => geographicSegments({ type: 'FeatureCollection', features: [{ geometry: { type: 'LineString', coordinates: [[999, 0]] } }] }), /coordinate/);
assert.equal(GLOBE_CITIES.length, 12);
const normal = await readFile('frontend/public/assets/earth-normal-2k.png');
assert.equal(normal.readUInt32BE(0), 0x89504e47);
assert.equal(normal.readUInt32BE(16), 2048); assert.equal(normal.readUInt32BE(20), 1024);
console.log('Passed adaptive marker bounds, limb occlusion, footprint tangency, observer horizon geometry, clock-split orbits, arrow direction, real GeoJSON projection, dateline/poles, and normal-map dimensions.');
