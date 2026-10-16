import assert from 'node:assert/strict';
import { build } from 'esbuild';

await build({ entryPoints: { 'orbital-controller': 'frontend/src/orbital-controller.ts',
  'orbital-math': 'frontend/src/orbital-math.ts' }, outdir: 'artifacts', bundle: true, platform: 'node', format: 'esm' });
const { OrbitalController } = await import('../artifacts/orbital-controller.js');
const { sampleBracket, samplePosition, sampleSun, exactAtClock, bufferHorizon, needsBuffer } = await import('../artifacts/orbital-math.js');
const epoch = Date.parse('2014-01-23T12:00:00.123Z');
const input = { timestamp: epoch, revision: 'r1', selected: '25544', generation: 0,
  observer: { lat: 40, lon: -74, elevation_m: 300 }, playing: false, speed: 1 };
const flush = () => new Promise(resolve => setImmediate(resolve));
function harness() {
  let wall = 0, revisionChanges = 0;
  const buffers = [], readings = [];
  const deferred = (requests, request, signal) => new Promise((resolve, reject) => requests.push({ request, signal, resolve, reject }));
  const controller = new OrbitalController(() => {}, () => revisionChanges++, {
    snapshot: (request, signal) => deferred(buffers, request, signal),
    reading: (request, signal) => deferred(readings, request, signal),
  }, () => wall);
  return { controller, buffers, readings, tick: (value, time) => { wall = time; controller.update(value); }, revisions: () => revisionChanges };
}
const snapshot = job => ({ revision: 'r1', frame: 'ITRS', units: 'km', adaptive: true,
  selected_satellite_id: job.request.selected_satellite_id, horizon_seconds: job.request.horizon_seconds,
  start_utc: job.request.timestamp, end_utc: new Date(Date.parse(job.request.timestamp) + job.request.horizon_seconds * 1000).toISOString(),
  objects: [], errors: [], sun_ecef: [1, 0, 0] });
const reading = job => ({ revision: 'r1', frame: 'ITRS', measurement: 'sgp4',
  satellite_id: job.request.selected, timestamp: new Date(job.request.timestamp).toISOString(), ecef_km: [1, 2, 3],
  observer: { latitude_deg: job.request.observer.lat, longitude_deg: job.request.observer.lon, elevation_m: job.request.observer.elevation_m ?? 0 } });

assert.equal(sampleBracket([0, 2, 10], -1), null);
assert.equal(sampleBracket([0, 2, 10], 11), null);
assert.equal(sampleBracket([0, 2, 10], 10).fraction, 1);
assert.equal(sampleBracket([0, 2, 10], 6).fraction, 0.5);
const irregular = { start_utc: new Date(epoch).toISOString(), end_utc: new Date(epoch + 10000).toISOString(), revision: 'r1', adaptive: true,
  selected_satellite_id: '25544', horizon_seconds: 10, sun_samples: { offsets_seconds: [0, 10], directions_ecef: [[1, 0, 0], [0, 1, 0]] } };
const object = { offsets_seconds: [0, 2, 10], ecef_km: [[0, 0, 0], [2, 4, 6], [10, 20, 30]] };
assert.deepEqual(samplePosition(object, irregular, epoch + 6000), [6, 12, 18]);
assert.equal(samplePosition(object, irregular, epoch + 11000), null, 'Never extrapolate across gaps');
assert(Math.abs(Math.hypot(...sampleSun(irregular, epoch + 5000)) - 1) < 1e-12);
assert.equal(sampleSun(irregular, epoch + 11000), null);
assert.equal(bufferHorizon(60, 0.3), 480);
assert.equal(bufferHorizon(60, 10), 600);
assert(!needsBuffer(irregular, epoch, 'r1', '25544', false, 60, 2));
assert(needsBuffer(irregular, epoch, 'r1', '25544', true, 60, 2));

{
  const h = harness(); h.tick(input, 0);
  h.buffers[0].resolve(snapshot(h.buffers[0])); h.readings[0].resolve(reading(h.readings[0])); await flush();
  assert(exactAtClock(h.controller.state().reading, epoch + 0.9, '25544', 'r1'));
  for (let time = 200; time < 5000; time += 200) h.tick(input, time);
  assert.equal(h.readings.length, 1, 'Paused readings do not poll');
  assert.equal(h.buffers.length, 1, 'Covered paused buffers do not poll');
  h.controller.dispose();
}
{
  const h = harness(); h.tick(input, 0);
  h.tick({ ...input, selected: '20580' }, 20);
  assert(h.readings[0].signal.aborted && h.buffers[0].signal.aborted);
  h.readings[0].resolve(reading(h.readings[0])); h.buffers[0].resolve(snapshot(h.buffers[0])); await flush();
  assert.equal(h.controller.state().reading, null, 'Late responses cannot restore an old selection');
  h.readings[1].resolve(reading(h.readings[1])); await flush();
  assert.equal(h.controller.state().reading.satellite_id, '20580');
  const sought = { ...input, generation: 1, timestamp: epoch + 3000 };
  h.tick(sought, 30); h.tick({ ...sought, generation: 2, timestamp: epoch + 4000 }, 50);
  h.tick({ ...sought, generation: 2, timestamp: epoch + 4000 }, 149);
  assert.equal(h.readings.length, 2, 'Rapid seeks are coalesced');
  h.tick({ ...sought, generation: 2, timestamp: epoch + 4000 }, 150);
  h.readings[2].resolve(reading(h.readings[2])); await flush();
  assert.equal(h.controller.state().readingGeneration, 2);
  h.controller.dispose();
}
{
  const h = harness(); const playing = { ...input, playing: true, speed: 60 }; h.tick(playing, 0);
  const first = snapshot(h.buffers[0]); h.buffers[0].resolve(first); h.readings[0].resolve(reading(h.readings[0])); await flush();
  h.tick({ ...playing, timestamp: epoch + 30000 }, 500);
  assert.equal(h.readings.length, 1, 'Playback readings are capped at one request per second');
  h.tick({ ...playing, timestamp: epoch + 60000 }, 1000);
  assert.equal(h.readings.length, 2);
  h.tick({ ...playing, timestamp: epoch + 400000 }, 6667);
  assert.equal(h.buffers.length, 2, '60x prefetch occurs before buffer expiry');
  assert.equal(h.controller.state().snapshot, first, 'Pending refresh retains a valid buffer');
  h.tick({ ...input, timestamp: epoch + 400000 }, 6670);
  assert(h.readings[1].signal.aborted, 'Pause cancels an in-flight playback reading');
  h.readings[1].resolve(reading(h.readings[1])); await flush();
  assert.equal(h.controller.state().reading, null);
  h.readings[2].resolve(reading(h.readings[2])); await flush();
  assert(exactAtClock(h.controller.state().reading, epoch + 400000, '25544', 'r1'));
  h.controller.dispose();
}
{
  const h = harness(); h.tick(input, 0);
  h.tick({ ...input, observer: { ...input.observer, lat: 41 } }, 10);
  h.readings[0].resolve(reading(h.readings[0])); await flush();
  assert.equal(h.controller.state().reading, null, 'Old observer geometry is discarded');
  h.readings[1].resolve({ ...reading(h.readings[1]), frame: 'TEME' }); await flush();
  assert.match(h.controller.state().readingError, /Invalid/);
  h.tick({ ...input, generation: 1 }, 20); h.tick({ ...input, generation: 1 }, 120);
  h.readings[2].resolve({ ...reading(h.readings[2]), revision: 'r2' });
  h.buffers.at(-1).resolve({ ...snapshot(h.buffers.at(-1)), revision: 'r2' }); await flush();
  assert.equal(h.revisions(), 1, 'Revision mismatch refresh is deduplicated');
  assert.equal(h.controller.state().reading, null);
  h.controller.dispose();
}
{
  const h = harness(); h.tick(input, 0); h.controller.dispose();
  h.buffers[0].resolve(snapshot(h.buffers[0])); h.readings[0].resolve(reading(h.readings[0])); await flush();
  assert.equal(h.controller.state().reading, null, 'Unmounted controllers ignore responses');
}
console.log('Passed orbital interpolation, exact clock, request cadence, delayed responses, seeks, observer changes, pause, 60x prefetch, and revision checks.');

{
  const h = harness(), first = { ...input, satelliteIds: ['25544', '20580'] };
  h.tick(first, 0); h.buffers[0].resolve(snapshot(h.buffers[0])); await flush();
  const next = { ...input, satelliteIds: ['25544', '48274'] };
  h.tick(next, 10); h.tick(next, 110);
  assert.equal(h.readings.length, 1, 'Display-only filter changes preserve the independent inspector request');
  assert(!h.readings[0].signal.aborted);
  assert.equal(h.buffers.length, 2, 'Filter changes request new objects even when previous time coverage is valid');
  assert.deepEqual(h.buffers[1].request.satellite_ids, next.satelliteIds);
  h.controller.dispose();
}

{
  const h = harness();
  const ids = Array.from({ length: 10000 }, (_, index) => String(index));
  const large = { ...input, satelliteIds: ['25544', ...ids] };
  h.tick(large, 0);
  const filtered = { ...large, satelliteIds: ['25544', '20580'] };
  h.tick(filtered, 10);
  assert(h.buffers[0].signal.aborted, 'Large obsolete buffers are cancelled on filtering');
  h.tick(filtered, 110);
  h.buffers[1].resolve(snapshot(h.buffers[1])); await flush();
  const newest = h.controller.state().snapshot;
  h.buffers[0].resolve(snapshot(h.buffers[0])); await flush();
  assert.equal(h.controller.state().snapshot, newest, 'A late large response cannot replace the filtered snapshot');
  h.controller.dispose();
}
