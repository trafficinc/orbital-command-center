import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import * as THREE from 'three';

await build({ entryPoints: ['frontend/src/earth-textures.ts'], outfile: 'artifacts/earth-textures.js',
  bundle: true, platform: 'node', format: 'esm', external: ['three'] });
const { EarthDetailTextures, earthDetailLimit, earthPixelRatio, configureEarthTexture } = await import('../artifacts/earth-textures.js');
assert.equal(earthDetailLimit('low', 16384), 0);
assert.equal(earthDetailLimit('balanced', 8192), 1);
assert.equal(earthDetailLimit('high', 8192), 2);
assert.equal(earthDetailLimit('high', 4096), 1);
assert.equal(earthDetailLimit('high', 2048), 0);
assert.equal(earthPixelRatio('low', 3), 1);
assert.equal(earthPixelRatio('balanced', 3), 2);
assert.equal(earthPixelRatio('high', 3), 2.5);
const texture = new THREE.Texture();
configureEarthTexture(texture, 32);
assert.equal(texture.anisotropy, 16);
assert.equal(texture.colorSpace, THREE.SRGBColorSpace);
assert.equal(texture.wrapS, THREE.RepeatWrapping);
assert.equal(texture.wrapT, THREE.ClampToEdgeWrapping);
assert.equal(texture.minFilter, THREE.LinearMipmapLinearFilter);
texture.dispose();

const settle = () => new Promise(resolve => setImmediate(resolve));
function fixture(maxSize = 8192) {
  const jobs = [], applied = [], freed = [];
  const make = name => { const value = new THREE.Texture(); value.addEventListener('dispose', () => freed.push(name)); return value; };
  const base = { day: make('base-day'), night: make('base-night') };
  const controller = new EarthDetailTextures(base, maxSize, 8, url => new Promise((resolve, reject) => {
    jobs.push({ url, resolve: () => resolve(make(url)), reject });
  }), (pair, width) => applied.push({ pair, width }));
  return { controller, jobs, applied, freed, base };
}
{
  const f = fixture();
  f.controller.update('high', 4); assert.equal(f.jobs.length, 0, 'No detail downloads at globe overview');
  f.controller.update('balanced', 2); f.controller.update('balanced', 2);
  assert.equal(f.jobs.length, 2, 'One flight even with repeated animation updates');
  f.jobs.forEach(job => job.resolve()); await settle();
  assert.equal(f.applied.at(-1).width, 4096);
  f.controller.update('balanced', 5); f.controller.update('balanced', 2);
  assert.equal(f.jobs.length, 2, 'Retain detail when zooming out and back in');
  f.controller.update('high', 2);
  assert.equal(f.applied.at(-1).width, 2048, 'Release old detail before upgrading');
  assert.equal(f.freed.length, 2);
  f.jobs.slice(2).forEach(job => job.resolve()); await settle();
  assert.equal(f.applied.at(-1).width, 8192);
  f.controller.update('low', 2);
  assert.equal(f.applied.at(-1).width, 2048);
  assert.equal(f.freed.length, 4);
  assert(!f.freed.includes('base-day'), 'Detail controller does not own base textures');
  f.controller.dispose();
}
{
  const f = fixture(); f.controller.update('high', 2); f.controller.update('low', 2);
  f.jobs.forEach(job => job.resolve()); await settle();
  assert.equal(f.applied.length, 0, 'Late loads cannot re-enable high detail after selecting Low');
  assert.equal(f.freed.length, 2);
  f.controller.dispose();
}
{
  const f = fixture(); f.controller.update('high', 2);
  f.jobs[0].resolve(); f.jobs[1].reject(new Error('Offline')); await settle();
  assert.equal(f.freed.length, 1, 'Dispose partially loaded pair');
  assert.equal(f.applied.length, 0, 'Failure keeps base imagery');
  f.controller.update('high', 2);
  assert(f.jobs[2].url.includes('4k'), 'Fall back from failed 8K to 4K');
  f.jobs[2].reject(new Error('Offline')); f.jobs[3].reject(new Error('Offline')); await settle();
  f.controller.update('high', 2); assert.equal(f.jobs.length, 4, 'No retry loop on missing assets');
  f.controller.dispose();
}
{
  const f = fixture(); f.controller.update('high', 2); f.controller.dispose();
  f.jobs.forEach(job => job.resolve()); await settle();
  assert.equal(f.freed.length, 2); assert.equal(f.applied.length, 0, 'Unmount does not apply late textures');
  f.controller.update('high', 2); assert.equal(f.jobs.length, 2);
}
{
  const f = fixture(4096); f.controller.update('high', 2);
  assert(f.jobs[0].url.includes('4k'));
  f.controller.dispose(); f.jobs.forEach(job => job.resolve()); await settle();
}
for (const path of ['earth-day.jpg', 'earth-day-4k.jpg', 'earth-day-8k.jpg', 'earth-night-2k.jpg', 'earth-night-4k.jpg']) {
  const bytes = await readFile(`frontend/public/assets/${path}`);
  assert.equal(bytes.readUInt16BE(0), 0xffd8, `${path} must be a JPEG, not an error page`);
  assert(bytes.length > 10000);
}
console.log('Passed Earth detail policies, filtering, progressive loading, single-flight/cache reuse, downgrade cleanup, GPU limits, partial failures, offline fallback, and unmount safety.');
