import type { Snapshot } from './types';
import { api } from './utils';

export type BufferRequest = { timestamp: string; adaptive: true; horizon_seconds: number;
  selected_satellite_id: string | null; satellite_ids?: string[] };

export class BufferRevisionError extends Error {
  constructor(public revision: string) { super('Catalog changed during position batching. Synchronizing.'); }
}

type FetchBatch = (request: BufferRequest, signal: AbortSignal) => Promise<Snapshot>;
const fetchBatch: FetchBatch = (request, signal) => api('/api/positions', {
  method: 'POST', signal, body: JSON.stringify(request),
});

export async function fetchBatchedSnapshots(request: BufferRequest, signal: AbortSignal, fetcher: FetchBatch = fetchBatch) {
  if (!request.satellite_ids) return fetcher(request, signal);
  const ids = [...new Set(request.satellite_ids)];
  if (!ids.length) throw new Error('Catalog is not ready for position sampling');
  if (request.selected_satellite_id && !ids.includes(request.selected_satellite_id)) throw new Error('Selected object is not in the catalog');
  // Prioritize the selected object and bound concurrent propagation requests.
  const selected = request.selected_satellite_id;
  const ordered = selected ? [selected, ...ids.filter(id => id !== selected)] : ids;
  const batches = Array.from({ length: Math.ceil(ordered.length / 1000) }, (_, index) => ordered.slice(index * 1000, (index + 1) * 1000));
  const results: Snapshot[] = new Array(batches.length);
  const jobs = new AbortController();
  const combined = AbortSignal.any([signal, jobs.signal]);
  let next = 0;
  async function worker() {
    while (next < batches.length) {
      combined.throwIfAborted();
      const index = next++, batch = batches[index];
      const dense = selected && batch.includes(selected) ? selected : null;
      const result = await fetcher({ ...request, satellite_ids: batch, selected_satellite_id: dense }, combined);
      combined.throwIfAborted();
      if (!result.adaptive || result.frame !== 'ITRS' || result.units !== 'km' || result.selected_satellite_id !== dense ||
          Date.parse(result.start_utc) !== Date.parse(request.timestamp) ||
          Date.parse(result.end_utc) !== Date.parse(request.timestamp) + request.horizon_seconds * 1000 ||
          result.horizon_seconds !== request.horizon_seconds) throw new Error('Incompatible orbital batch coverage');
      const returnedIds = [...result.objects, ...result.errors].map(object => object.satellite_id);
      const expected = new Set(batch);
      if (returnedIds.length !== batch.length || new Set(returnedIds).size !== batch.length || returnedIds.some(id => !expected.has(id))) {
        throw new Error('Incomplete orbital batch response');
      }
      results[index] = result;
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(3, batches.length) }, () => worker()));
    const first = results[0];
    const mismatch = results.find(result => result.revision !== first.revision);
    if (mismatch) throw new BufferRevisionError(mismatch.revision);
    return { ...first, selected_satellite_id: selected,
      objects: results.flatMap(result => result.objects), errors: results.flatMap(result => result.errors) };
  } catch (error) {
    jobs.abort();
    throw error;
  }
}
