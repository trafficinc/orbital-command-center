import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { formatDate, formatTime, safeTimezone, timezoneLabel } from './timezone';

const defaultValue = { zone: 'UTC', setZone: (_zone: string) => {},
  time: (value: string | number, seconds = true) => formatTime(value, 'UTC', seconds),
  date: (value: string | number) => formatDate(value, 'UTC'),
  label: (value: string | number) => timezoneLabel(value, 'UTC') };
const TimezoneContext = createContext(defaultValue);

export function TimezoneProvider({ children }: { children: ReactNode }) {
  const [zone, setZone] = useState(() => {
    try { return safeTimezone(JSON.parse(localStorage.getItem('orbital-timezone') || '"UTC"')); }
    catch { return 'UTC'; }
  });
  useEffect(() => { try { localStorage.setItem('orbital-timezone', JSON.stringify(zone)); } catch {} }, [zone]);
  const value = useMemo(() => ({ zone, setZone: (value: string) => setZone(safeTimezone(value)),
    time: (value: string | number, seconds = true) => formatTime(value, zone, seconds),
    date: (value: string | number) => formatDate(value, zone), label: (value: string | number) => timezoneLabel(value, zone) }), [zone]);
  return <TimezoneContext.Provider value={value}>{children}</TimezoneContext.Provider>;
}

export const useTimezone = () => useContext(TimezoneContext);
