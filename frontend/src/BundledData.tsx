import { LoaderCircle, Save } from 'lucide-react';
import type { CatalogStatus } from './types';
import { utcDate, utcTime } from './utils';

export function BundledData({ bundle, busy, error, onUpdate }: {
  bundle: CatalogStatus['bundle']; busy: boolean; error: string; onUpdate: () => void;
}) {
  if (!bundle) return null;
  const updating = busy || bundle.updating;
  return <section className="bundled-data" aria-label="Repository data">
    <div className="source-row"><span>Bundled acquisition</span><span>{utcDate(bundle.downloaded_at)}<small>{utcTime(bundle.downloaded_at)} UTC</small></span></div>
    {bundle.updated_at && <div className="source-row"><span>Last bundle saved</span><span>{utcDate(bundle.updated_at)}<small>{utcTime(bundle.updated_at)} UTC</small></span></div>}
    {(error || bundle.last_error) && <div className="notice error-notice" role="alert">{error || bundle.last_error}</div>}
    {bundle.enabled && <div className="bundle-action"><button className="secondary-button" disabled={updating}
      title="Update the bundled JSON files in this local checkout" onClick={onUpdate}>
      {updating ? <LoaderCircle size={14} className="spin" /> : <Save size={14} />}
      {updating ? 'Updating bundled data' : 'Update bundled data'}
    </button><span className="subtle" role="status">{updating ? 'Validating and saving' : bundle.updated_at && !bundle.last_error ? 'Bundle saved' : ''}</span></div>}
  </section>;
}
