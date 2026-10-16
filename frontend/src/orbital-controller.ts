import type { ExactReading, Observer, Snapshot } from './types';
import { api, iso } from './utils';
import { bufferHorizon, exactAtClock, needsBuffer, snapshotCovers } from './orbital-math';
import { BufferRevisionError, fetchBatchedSnapshots } from './snapshot-batches';
import type { BufferRequest } from './snapshot-batches';

export type OrbitalInput = {
  timestamp: number; revision?: string; selected: string; generation: number;
  observer: Observer; playing: boolean; speed: number;
  satelliteIds?: string[];
};
export type OrbitalOutput = {
  snapshot: Snapshot | null; reading: ExactReading | null;
  bufferError: string; readingError: string; readingBusy: boolean;
  readingGeneration: number | null;
};
export type OrbitalTransport = {
  snapshot: (request: BufferRequest, signal: AbortSignal) => Promise<Snapshot>;
  reading: (request: OrbitalInput, signal: AbortSignal) => Promise<ExactReading>;
};

const defaultTransport: OrbitalTransport = {
  snapshot: (request, signal) => fetchBatchedSnapshots(request, AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    (batch, batchSignal) => api('/api/positions', { method: 'POST',
      signal: AbortSignal.any([batchSignal, AbortSignal.timeout(20000)]), body: JSON.stringify(batch) })),
  reading: (request, signal) => {
    const query = new URLSearchParams({ timestamp: iso(request.timestamp), lat: String(request.observer.lat),
      lon: String(request.observer.lon), observer_elevation_m: String(request.observer.elevation_m ?? 0) });
    return api(`/api/satellites/${encodeURIComponent(request.selected)}/position?${query}`,
      { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  },
};

const bufferContext = (input: OrbitalInput) => `${input.revision}:${input.selected}:${input.generation}:${input.satelliteIds?.join(',') ?? 'all'}`;
const readingContext = (input: OrbitalInput) => `${input.revision}:${input.selected}:${input.generation}:${input.observer.lat}:${input.observer.lon}:${input.observer.elevation_m ?? 0}:${input.playing}`;

export class OrbitalController {
  private output: OrbitalOutput = { snapshot: null, reading: null, bufferError: '', readingError: '', readingBusy: false, readingGeneration: null };
  private input: OrbitalInput | null = null;
  private bufferJob: AbortController | null = null;
  private readingJob: AbortController | null = null;
  private bufferSerial = 0;
  private readingSerial = 0;
  private nextBuffer = 0;
  private nextReading = 0;
  private latency = 0.3;
  private disposed = false;
  private reportedRevision = '';
  private bufferDirty = true;

  constructor(private onChange: (output: OrbitalOutput) => void,
    private onRevisionMismatch: () => void,
    private transport: OrbitalTransport = defaultTransport,
    private wallClock: () => number = () => performance.now()) {}

  state() { return this.output; }

  private change(fields: Partial<OrbitalOutput>) {
    if (this.disposed) return;
    this.output = { ...this.output, ...fields };
    this.onChange(this.output);
  }

  update(input: OrbitalInput) {
    if (this.disposed) return;
    const previous = this.input;
    this.input = input;
    const wall = this.wallClock();
    if (!previous || bufferContext(previous) !== bufferContext(input)) {
      this.bufferDirty = true;
      this.bufferJob?.abort(); this.bufferJob = null; this.bufferSerial++; this.nextBuffer = previous ? wall + 100 : 0;
      this.change({ bufferError: '', snapshot: snapshotCovers(this.output.snapshot, input.timestamp, input.revision) ? this.output.snapshot : null });
    }
    if (!previous || readingContext(previous) !== readingContext(input)) {
      this.readingJob?.abort(); this.readingJob = null; this.readingSerial++; this.nextReading = 0;
      if (previous && previous.generation !== input.generation) this.nextReading = wall + 100;
      this.change({ reading: null, readingGeneration: null, readingError: '', readingBusy: false });
    }
    if (!input.revision || !input.selected) return;
    if (!this.readingJob && wall >= this.nextReading &&
      (input.playing || !exactAtClock(this.output.reading, input.timestamp, input.selected, input.revision))) this.fetchReading({ ...input });
    if ((!input.satelliteIds || input.satelliteIds.length) && !this.bufferJob && wall >= this.nextBuffer && (this.bufferDirty || needsBuffer(this.output.snapshot, input.timestamp, input.revision,
      input.selected, input.playing, input.speed, this.latency))) this.fetchBuffer({ ...input });
  }

  private catalogChanged(revision: string) {
    if (this.reportedRevision === revision) return;
    this.reportedRevision = revision;
    this.onRevisionMismatch();
  }

  private async fetchBuffer(request: OrbitalInput) {
    const job = new AbortController(); this.bufferJob = job;
    const serial = ++this.bufferSerial, start = this.wallClock();
    this.nextBuffer = start + 1000;
    try {
      const result = await this.transport.snapshot({ timestamp: iso(request.timestamp - 1000), adaptive: true,
        horizon_seconds: bufferHorizon(request.speed, this.latency), selected_satellite_id: request.selected,
        satellite_ids: request.satelliteIds }, job.signal);
      if (this.disposed || serial !== this.bufferSerial || job.signal.aborted) return;
      this.latency = this.latency * 0.7 + Math.min(10, Math.max(0.05, (this.wallClock() - start) / 1000)) * 0.3;
      if (result.revision !== request.revision) {
        this.change({ bufferError: 'Catalog changed. Synchronizing.' }); this.catalogChanged(result.revision); return;
      }
      if (!result.adaptive || result.frame !== 'ITRS' || result.units !== 'km' || result.selected_satellite_id !== request.selected) throw new Error('Invalid orbital buffer response');
      if (!snapshotCovers(result, this.input!.timestamp, request.revision)) return;
      this.bufferDirty = false;
      this.change({ snapshot: result, bufferError: '' });
    } catch (error) {
      if (this.disposed || serial !== this.bufferSerial || job.signal.aborted) return;
      this.nextBuffer = this.wallClock() + 5000;
      if (error instanceof BufferRevisionError) this.catalogChanged(error.revision);
      this.change({ bufferError: error instanceof Error ? error.message : 'Position buffer unavailable. Retrying.' });
    } finally {
      if (serial === this.bufferSerial) this.bufferJob = null;
    }
  }

  private async fetchReading(request: OrbitalInput) {
    const job = new AbortController(); this.readingJob = job;
    const serial = ++this.readingSerial;
    this.nextReading = this.wallClock() + 1000;
    this.change({ readingBusy: true });
    try {
      const result = await this.transport.reading(request, job.signal);
      if (this.disposed || serial !== this.readingSerial || job.signal.aborted) return;
      if (result.revision !== request.revision) {
        this.change({ readingError: 'Catalog changed. Synchronizing.' }); this.catalogChanged(result.revision); return;
      }
      const observer = result.observer;
      if (result.satellite_id !== request.selected || result.measurement !== 'sgp4' || result.frame !== 'ITRS' ||
        Date.parse(result.timestamp) !== Math.trunc(request.timestamp) || !observer ||
        observer.latitude_deg !== request.observer.lat || observer.longitude_deg !== request.observer.lon ||
        observer.elevation_m !== (request.observer.elevation_m ?? 0)) throw new Error('Invalid exact reading response');
      if (!this.input!.playing && !exactAtClock(result, this.input!.timestamp, this.input!.selected, this.input!.revision)) return;
      this.change({ reading: result, readingGeneration: request.generation, readingError: '' });
    } catch (error) {
      if (this.disposed || serial !== this.readingSerial || job.signal.aborted) return;
      this.nextReading = this.wallClock() + 3000;
      this.change({ readingError: error instanceof Error ? error.message : 'Exact reading unavailable. Retrying.' });
    } finally {
      if (serial === this.readingSerial) { this.readingJob = null; this.change({ readingBusy: false }); }
    }
  }

  dispose() {
    this.disposed = true;
    this.bufferSerial++; this.readingSerial++;
    this.bufferJob?.abort(); this.readingJob?.abort();
  }
}
