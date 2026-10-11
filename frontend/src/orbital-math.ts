import type { ExactReading, Snapshot, SnapshotObject } from './types';

export function snapshotCovers(snapshot: Snapshot | null, timestamp: number, revision?: string) {
  return Boolean(snapshot && (!revision || snapshot.revision === revision) &&
    timestamp >= Date.parse(snapshot.start_utc) && timestamp <= Date.parse(snapshot.end_utc));
}

export function sampleBracket(offsets: number[], elapsedSeconds: number) {
  if (offsets.length < 2 || elapsedSeconds < offsets[0] || elapsedSeconds > offsets[offsets.length - 1]) return null;
  let low = 0, high = offsets.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (offsets[middle] <= elapsedSeconds) low = middle;
    else high = middle;
  }
  if (low === offsets.length - 1) low--;
  const duration = offsets[low + 1] - offsets[low];
  if (duration <= 0) return null;
  return { index: low, fraction: (elapsedSeconds - offsets[low]) / duration,
    start: offsets[low], end: offsets[low + 1] };
}

export function objectBracket(object: SnapshotObject, snapshot: Snapshot, timestamp: number) {
  const start = Date.parse(snapshot.start_utc);
  const offsets = object.offsets_seconds || [0, (Date.parse(snapshot.end_utc) - start) / 1000];
  return sampleBracket(offsets, (timestamp - start) / 1000);
}

export function samplePosition(object: SnapshotObject, snapshot: Snapshot, timestamp: number) {
  const bracket = objectBracket(object, snapshot, timestamp);
  if (!bracket) return null;
  const first = object.ecef_km[bracket.index], last = object.ecef_km[bracket.index + 1];
  return first.map((value, index) => value + (last[index] - value) * bracket.fraction);
}

export function sampleSun(snapshot: Snapshot, timestamp: number) {
  const samples = snapshot.sun_samples;
  if (!samples) return snapshot.sun_ecef;
  const bracket = sampleBracket(samples.offsets_seconds, (timestamp - Date.parse(snapshot.start_utc)) / 1000);
  if (!bracket) return null;
  const first = samples.directions_ecef[bracket.index], last = samples.directions_ecef[bracket.index + 1];
  const vector = first.map((value, index) => value + (last[index] - value) * bracket.fraction);
  const length = Math.hypot(...vector);
  return length ? vector.map(value => value / length) : null;
}

export function exactAtClock(reading: ExactReading | null, timestamp: number, selected: string, revision?: string) {
  return Boolean(reading && reading.satellite_id === selected && (!revision || reading.revision === revision) &&
    Date.parse(reading.timestamp) === Math.trunc(timestamp));
}

export function bufferHorizon(speed: number, latencySeconds: number) {
  return Math.min(600, Math.max(120, Math.ceil(speed * Math.max(8, latencySeconds * 4 + 3))));
}

export function needsBuffer(snapshot: Snapshot | null, timestamp: number, revision: string,
  selected: string, playing: boolean, speed: number, latencySeconds: number) {
  if (!snapshotCovers(snapshot, timestamp, revision) || !snapshot?.adaptive || snapshot.selected_satellite_id !== selected) return true;
  if (!playing) return false;
  const remaining = (Date.parse(snapshot.end_utc) - timestamp) / 1000;
  const lead = speed * Math.max(1.5, latencySeconds * 2 + 0.5);
  const horizon = snapshot.horizon_seconds || (Date.parse(snapshot.end_utc) - Date.parse(snapshot.start_utc)) / 1000;
  return remaining <= lead || horizon < bufferHorizon(speed, latencySeconds) * 0.75;
}
