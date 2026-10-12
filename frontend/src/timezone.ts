import { Temporal } from '@js-temporal/polyfill';

export function validTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || /^[+-]/.test(value)) return false;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: value }).format(); return true; }
  catch { return false; }
}

export const safeTimezone = (value: unknown) => validTimezone(value) ? value : 'UTC';
export const browserTimezone = () => safeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
export function timezoneOptions(selected = 'UTC') {
  const supported = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return [...new Set(['UTC', browserTimezone(), safeTimezone(selected), ...supported])].sort();
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string, kind: 'date' | 'time' | 'minute' | 'offset') {
  const key = `${zone}:${kind}`;
  if (!formatters.has(key)) {
    if (formatters.size > 128) formatters.delete(formatters.keys().next().value!);
    formatters.set(key, new Intl.DateTimeFormat('en-GB', { timeZone: zone,
      ...(kind === 'date' ? { day: '2-digit', month: 'short', year: 'numeric' } as const :
        kind === 'offset' ? { timeZoneName: 'shortOffset' } as const :
          { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(kind === 'time' ? { second: '2-digit' } : {}) } as const),
    }));
  }
  return formatters.get(key)!;
}

export const formatTime = (value: string | number, zone = 'UTC', seconds = true) => formatter(zone, seconds ? 'time' : 'minute').format(new Date(value));
export const formatDate = (value: string | number, zone = 'UTC') => formatter(zone, 'date').format(new Date(value));
export function timezoneLabel(value: string | number, zone = 'UTC') {
  if (zone === 'UTC') return 'UTC';
  return (formatter(zone, 'offset').formatToParts(new Date(value)).find(part => part.type === 'timeZoneName')?.value || zone).replace('GMT', 'UTC');
}

const zonedInstant = (instant: number, zone: string) => Temporal.Instant.fromEpochMilliseconds(Math.trunc(instant)).toZonedDateTimeISO(zone);
export function localDateTime(instant: number, zone: string) {
  return zonedInstant(instant, zone).toPlainDateTime().toString({ smallestUnit: 'minute' });
}

export type LocalTimeResolution = { choices: { instant: number; label: string }[]; error: string };
export function resolveLocalTime(value: string, zone: string): LocalTimeResolution {
  try {
    const plain = Temporal.PlainDateTime.from(value, { overflow: 'reject' });
    const earlier = plain.toZonedDateTime(zone, { disambiguation: 'earlier' });
    const later = plain.toZonedDateTime(zone, { disambiguation: 'later' });
    if (!earlier.toPlainDateTime().equals(plain) || !later.toPlainDateTime().equals(plain)) {
      return { choices: [], error: `This local time does not exist in ${zone}. Choose another time.` };
    }
    if (earlier.epochMilliseconds === later.epochMilliseconds) return { choices: [{ instant: earlier.epochMilliseconds, label: timezoneLabel(earlier.epochMilliseconds, zone) }], error: '' };
    return { choices: [{ instant: earlier.epochMilliseconds, label: `Earlier (${timezoneLabel(earlier.epochMilliseconds, zone)})` },
      { instant: later.epochMilliseconds, label: `Later (${timezoneLabel(later.epochMilliseconds, zone)})` }], error: '' };
  } catch { return { choices: [], error: 'Enter a valid date and time.' }; }
}

export function localDay(instant: number, zone: string) {
  const start = zonedInstant(instant, zone).startOfDay();
  const end = start.add({ days: 1 }).startOfDay();
  const beginning = start.epochMilliseconds, ending = end.epochMilliseconds;
  return { start: beginning, end: ending, seconds: Math.round((ending - beginning) / 1000),
    ticks: Array.from({ length: 5 }, (_, index) => {
      const timestamp = beginning + (ending - beginning) * index / 4;
      const label = formatTime(timestamp, zone, false);
      return { timestamp, label: index === 4 && label === '00:00' ? '24:00' : label };
    }) };
}
