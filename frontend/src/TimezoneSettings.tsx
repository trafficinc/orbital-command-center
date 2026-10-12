import { useEffect, useMemo, useState } from 'react';
import { LocateFixed, RotateCcw } from 'lucide-react';
import { browserTimezone, timezoneOptions, validTimezone } from './timezone';
import { useTimezone } from './TimezoneContext';

export function TimezoneSettings() {
  const { zone, setZone } = useTimezone();
  const [draft, setDraft] = useState(zone), [error, setError] = useState('');
  const zones = useMemo(() => timezoneOptions(zone), [zone]);
  useEffect(() => { setDraft(zone); setError(''); }, [zone]);
  const apply = () => {
    if (!validTimezone(draft.trim())) { setError('Choose a valid IANA timezone or UTC.'); return; }
    setZone(draft.trim()); setError('');
  };
  const choose = (value: string) => { setDraft(value); setError(''); setZone(value); };
  return <section className="timezone-settings">
    <label htmlFor="display-timezone">Display timezone</label>
    <div className="timezone-setting-controls"><input id="display-timezone" aria-label="Display timezone" list="timezone-options" value={draft}
      onChange={event => setDraft(event.target.value)} onBlur={apply} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); apply(); } }} />
      <datalist id="timezone-options">{zones.map(value => <option key={value} value={value} />)}</datalist>
      <button className="icon-button" type="button" title="Use browser timezone" aria-label="Use browser timezone" onClick={() => choose(browserTimezone())}><LocateFixed size={15} /></button>
      <button className="icon-button" type="button" title="Reset timezone to UTC" aria-label="Reset timezone to UTC" onClick={() => choose('UTC')}><RotateCcw size={15} /></button>
    </div>{error && <div className="notice error-notice" role="alert">{error}</div>}
  </section>;
}
