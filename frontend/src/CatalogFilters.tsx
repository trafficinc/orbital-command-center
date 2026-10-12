import { ArrowDownUp, X } from 'lucide-react';
import type { CatalogFilterState, CatalogStatus } from './types';
import { DEFAULT_FILTERS, OBJECT_TYPES, PURPOSES } from './catalog-filters';

export function CatalogFilters({ filters, onChange, groups, query, clearQuery }: {
  filters: CatalogFilterState; onChange: (filters: CatalogFilterState) => void;
  groups: CatalogStatus['groups']; query: string; clearQuery: () => void;
}) {
  const active = filters.sources.length + filters.object_types.length + filters.purposes.length +
    ['inclination_min', 'inclination_max', 'period_min', 'period_max', 'max_age_days'].filter(key => filters[key as keyof CatalogFilterState] !== '').length + Number(Boolean(query));
  const choices = (key: 'sources' | 'object_types' | 'purposes', options: Record<string, string>) => <div className="filter-choices">
    {Object.entries(options).map(([value, label]) => <label key={value}><input type="checkbox" checked={filters[key].includes(value)}
      onChange={event => onChange({ ...filters, [key]: event.target.checked ? [...filters[key], value] : filters[key].filter(item => item !== value) })} />{label}</label>)}
  </div>;
  return <div className="catalog-filter-controls">
    <details><summary>Filters <span>{active || ''}</span></summary><div className="catalog-filter-fields">
      <fieldset><legend>Sources</legend>{choices('sources', Object.fromEntries(groups.map(source => [source.id, source.name])))}</fieldset>
      <fieldset><legend>Object type</legend>{choices('object_types', OBJECT_TYPES)}</fieldset>
      <fieldset><legend>Purpose</legend>{choices('purposes', PURPOSES)}</fieldset>
      <fieldset><legend>Orbital ranges</legend><div className="filter-ranges">
        {[['inclination_min', 'Minimum inclination', 180], ['inclination_max', 'Maximum inclination', 180],
          ['period_min', 'Minimum period (min)', 100000], ['period_max', 'Maximum period (min)', 100000], ['max_age_days', 'Maximum element age (days)', 36500]].map(([key, label, max]) =>
          <label key={key}>{label}<input type="number" min={0} max={max} step="any" aria-label={String(label)} value={filters[key as keyof CatalogFilterState] as string}
            onChange={event => onChange({ ...filters, [key]: event.target.value })} /></label>)}
      </div></fieldset>
    </div></details>
    <div className="catalog-sort"><select aria-label="Catalog sort" value={filters.sort} onChange={event => onChange({ ...filters, sort: event.target.value })}>
      <option value="name">Name</option><option value="norad">NORAD ID</option><option value="inclination">Inclination</option><option value="period">Period</option><option value="epoch">Element epoch</option>
    </select><button className="icon-button" title={filters.direction === 'asc' ? 'Sort descending' : 'Sort ascending'} aria-label="Reverse catalog sort"
      onClick={() => onChange({ ...filters, direction: filters.direction === 'asc' ? 'desc' : 'asc' })}><ArrowDownUp size={14} /></button>
      <button className="icon-button" title="Clear filters" aria-label="Clear filters" onClick={() => { onChange(DEFAULT_FILTERS); clearQuery(); }}><X size={14} /></button>
    </div>
  </div>;
}
