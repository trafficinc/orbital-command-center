import type { Satellite } from './types';

export const GROUP_NAMES: Record<string, string> = {
  stations: 'Space stations', visual: 'Bright objects', 'gps-ops': 'GPS constellation', custom: 'Custom catalog',
};
export const GROUP_COLORS: Record<string, string> = {
  stations: '#57e0d0', visual: '#a8c5ed', 'gps-ops': '#e8b76a', custom: '#a8c5ed',
};
export const PRESETS = [
  { name: 'New York', lat: 40.7128, lon: -74.006 },
  { name: 'London', lat: 51.5074, lon: -0.1278 },
  { name: 'Tokyo', lat: 35.6762, lon: 139.6503 },
  { name: 'Sydney', lat: -33.8688, lon: 151.2093 },
  { name: 'Cape Town', lat: -33.9249, lon: 18.4241 },
];

export function displayName(sat?: Satellite) {
  if (!sat) return 'Select a satellite';
  const names: Record<string, string> = {
    '25544': 'International Space Station', '20580': 'Hubble Space Telescope', '48274': 'Tiangong Space Station',
  };
  return names[sat.satellite_id] || sat.name;
}

export const iso = (ms: number) => new Date(ms).toISOString();
export const utcTime = (value: string | number, seconds = true) => new Date(value).toLocaleTimeString('en-GB', {
  timeZone: 'UTC', hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}),
});
export const utcDate = (value: string | number) => new Date(value).toLocaleDateString('en-GB', {
  timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric',
});
export const coordinate = (value: number, latitude = true) => `${Math.abs(value).toFixed(2)}\u00b0 ${value >= 0 ? (latitude ? 'N' : 'E') : (latitude ? 'S' : 'W')}`;

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(typeof body.detail === 'string' ? body.detail : `Request failed (${response.status})`);
  }
  return response.json();
}

export function downloadFile(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
