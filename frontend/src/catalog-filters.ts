import type { CatalogFilterState } from './types';

export const OBJECT_TYPES: Record<string, string> = { payload: 'Payload', rocket_body: 'Rocket body', debris: 'Debris', unknown: 'Unknown' };
export const PURPOSES: Record<string, string> = { communications: 'Communications', navigation: 'Navigation', weather: 'Weather',
  earth_observation: 'Earth observation', science: 'Science', crewed_station: 'Crewed station', unknown: 'Unknown' };
export const DEFAULT_FILTERS: CatalogFilterState = { sources: [], object_types: [], purposes: [], inclination_min: '', inclination_max: '',
  period_min: '', period_max: '', max_age_days: '', sort: 'name', direction: 'asc' };

export function filterRequest(filters: CatalogFilterState, query: string, ids: string[] | null, asOf: number | null) {
  const numeric = Object.fromEntries(['inclination_min', 'inclination_max', 'period_min', 'period_max', 'max_age_days'].map(key =>
    [key, filters[key as keyof CatalogFilterState] === '' ? null : Number(filters[key as keyof CatalogFilterState])]));
  return { ...numeric, query, ids, sources: filters.sources, object_types: filters.object_types, purposes: filters.purposes,
    sort: filters.sort, direction: filters.direction, as_of: asOf === null ? null : new Date(asOf).toISOString() };
}

export function virtualWindow(length: number, scrollTop: number, height: number, rowHeight: number) {
  const start = Math.min(Math.max(0, length - 1), Math.max(0, Math.floor(scrollTop / rowHeight) - 4));
  const end = Math.min(length, Math.ceil((scrollTop + height) / rowHeight) + 4);
  return { start, end, before: start * rowHeight, after: Math.max(0, length - end) * rowHeight };
}
