import { useEffect, useRef, useState } from 'react';
import { localDateTime } from './timezone';

export function LocalDateTimeInput({ instant, zone, className, label, onChange }: {
  instant: number; zone: string; className?: string; label: string; onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(() => localDateTime(instant, zone));
  const editing = useRef(false), previousZone = useRef(zone);
  useEffect(() => {
    if (!editing.current || previousZone.current !== zone) setDraft(localDateTime(instant, zone));
    previousZone.current = zone;
  }, [instant, zone]);
  return <input type="datetime-local" step="60" className={className} aria-label={label} value={draft}
    title={`Date and time in ${zone}`} onFocus={() => { editing.current = true; setDraft(localDateTime(instant, zone)); }}
    onBlur={() => { editing.current = false; setDraft(localDateTime(instant, zone)); }}
    onClick={event => { try { event.currentTarget.showPicker(); } catch {} }}
    onChange={event => { setDraft(event.target.value); if (event.target.value) onChange(event.target.value); }} />;
}
