import assert from 'node:assert/strict';
import { build } from 'esbuild';

await build({ entryPoints: ['frontend/src/snapshot-batches.ts'], outfile: 'artifacts/snapshot-batches.js',
  bundle: true, platform: 'node', format: 'esm' });
const { fetchBatchedSnapshots, BufferRevisionError } = await import('../artifacts/snapshot-batches.js');
const signal = new AbortController().signal;
const request = { timestamp: '2026-10-11T05:00:00.123Z', adaptive: true, horizon_seconds: 480,
  selected_satellite_id: '6001', satellite_ids: Array.from({ length: 6001 }, (_, index) => String(index + 1)) };
const result = batch => ({ revision: 'r1', frame: 'ITRS', units: 'km', adaptive: true,
  start_utc: batch.timestamp, end_utc: new Date(Date.parse(batch.timestamp) + batch.horizon_seconds * 1000).toISOString(),
  horizon_seconds: batch.horizon_seconds, selected_satellite_id: batch.selected_satellite_id,
  objects: batch.satellite_ids.map(id => ({ satellite_id: id, offsets_seconds: [0, 480], ecef_km: [[1, 2, 3], [4, 5, 6]] })),
  errors: [], sun_ecef: [1, 0, 0] });
{
  let active = 0, peak = 0;
  const jobs = [];
  const merged = await fetchBatchedSnapshots(request, signal, async batch => {
    active++; peak = Math.max(peak, active); jobs.push(batch);
    assert(batch.satellite_ids.length <= 1000);
    await new Promise(resolve => setTimeout(resolve, 5)); active--;
    const data = result(batch);
    if (batch.satellite_ids.includes('42')) {
      data.objects = data.objects.filter(object => object.satellite_id !== '42');
      data.errors = [{ satellite_id: '42', error: 'Propagation failed' }];
    }
    return data;
  });
  assert.equal(jobs.length, 7);
  assert.equal(peak, 3, 'Propagation concurrency is bounded');
  assert.equal(jobs.filter(job => job.selected_satellite_id).length, 1);
  assert.equal(jobs[0].satellite_ids[0], '6001', 'Selected object is sampled first');
  assert.equal(merged.selected_satellite_id, '6001');
  assert.equal(merged.objects.length, 6000);
  assert.equal(merged.errors.length, 1);
}
await assert.rejects(fetchBatchedSnapshots(request, signal, async batch => ({ ...result(batch),
  revision: batch.satellite_ids.includes('2000') ? 'r2' : 'r1' })), BufferRevisionError);
for (const mutation of [data => ({ ...data, end_utc: '2026-10-11T06:00:00Z' }),
  data => ({ ...data, frame: 'GCRS' }), data => ({ ...data, objects: [] })]) {
  await assert.rejects(fetchBatchedSnapshots(request, signal, async batch => mutation(result(batch))), /batch/);
}
{
  const controller = new AbortController(); let calls = 0;
  await assert.rejects(fetchBatchedSnapshots(request, controller.signal, async (batch, batchSignal) => {
    calls++; controller.abort();
    assert(batchSignal.aborted);
    return result(batch);
  }), /abort/i);
  assert(calls <= 3, 'Cancellation prevents further batch requests');
}
{
  let siblingSignal;
  await assert.rejects(fetchBatchedSnapshots(request, signal, async (batch, batchSignal) => {
    if (batch.selected_satellite_id) throw new Error('Upstream failure');
    siblingSignal = batchSignal;
    return result(batch);
  }), /Upstream failure/);
  assert(siblingSignal.aborted, 'One failed batch cancels sibling requests');
}
await assert.rejects(fetchBatchedSnapshots({ ...request, satellite_ids: [] }, signal), /not ready/);
await assert.rejects(fetchBatchedSnapshots({ ...request, satellite_ids: ['1'] }, signal), /not in/);
const small = { ...request, satellite_ids: ['6001', '1', '1'] };
assert.equal((await fetchBatchedSnapshots(small, signal, async batch => result(batch))).objects.length, 2);
const large = { ...request, satellite_ids: Array.from({ length: 10000 }, (_, index) => String(index + 1)) };
const full = await fetchBatchedSnapshots(large, signal, async batch => result(batch));
assert.equal(full.objects.length, 10000);
assert.equal(new Set(full.objects.map(object => object.satellite_id)).size, 10000);
console.log('Passed 6001-object batching, selected priority, bounded concurrency, coverage/frame checks, revision changes, per-object errors, cancellation, and partial failures.');
