import type { CatalogDisplay, Snapshot } from './types';
import { snapshotCovers } from './orbital-math';

export const DISPLAY_BUDGETS = [100, 500, 1000, 2000, 5000, 10000];
export const validDisplayBudget = (value: number) => DISPLAY_BUDGETS.includes(value) ? value : 2000;

export function sampledCoverage(display: CatalogDisplay | null, snapshot: Snapshot | null, timestamp: number, revision?: string) {
  const requested = new Set(display?.satellites.map(satellite => satellite.satellite_id));
  const valid = snapshotCovers(snapshot, timestamp, revision);
  const displayed = valid ? snapshot!.objects.filter(object => requested.has(object.satellite_id)).length : 0;
  const failed = valid ? snapshot!.errors.filter(object => requested.has(object.satellite_id)).length : 0;
  return { displayed, failed, sampling: display === null || displayed + failed < requested.size };
}

export function CatalogCoverage({ loaded, matching, displayed, failed, sampling, truncated, pinned, budget, onBudget }: {
  loaded?: number; matching?: number; displayed: number; failed: number; sampling: boolean;
  truncated: boolean; pinned: boolean; budget: number; onBudget: (value: number) => void;
}) {
  return <section className="catalog-coverage" aria-label="Catalog coverage" data-loaded={loaded}
    data-matching={matching} data-displayed={displayed} data-sampling={sampling}>
    <dl>{[['Loaded', loaded], ['Matching', matching], ['Displayed', displayed]].map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd className="mono">{typeof value === 'number' ? value.toLocaleString() : '--'}</dd></div>)}</dl>
    <label className="catalog-budget"><span>Globe limit</span><select aria-label="Globe object budget" value={budget}
      onChange={event => onBudget(Number(event.target.value))}>
      {DISPLAY_BUDGETS.map(value => <option key={value} value={value}>{value.toLocaleString()}</option>)}
    </select></label>
    <div className="coverage-state" role="status">
      {truncated && <span className="amber-text">Limited to {budget.toLocaleString()}</span>}
      {sampling && <span>Sampling</span>}
      {failed > 0 && <span className="amber-text">{failed.toLocaleString()} unavailable</span>}
      {pinned && <span>+ Selected object</span>}
    </div>
  </section>;
}
