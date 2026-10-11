import type { Forecast, Pass, PassInterval, ViewingWindow } from './types';

export type ForecastEntry = { key: string; pass: Pass; interval: PassInterval; window?: ViewingWindow };

export function forecastEntries(forecast: Forecast | null): ForecastEntry[] {
  if (!forecast) return [];
  return forecast.passes.flatMap<ForecastEntry>(pass => forecast.visibility_mode === 'potentially_visible'
    ? pass.viewing_windows.map(window => ({ key: window.start_utc, pass, interval: window, window }))
    : [{ key: pass.rise_utc, pass, interval: pass }]);
}

export function formatDuration(seconds: number) {
  const duration = Math.max(0, Math.round(seconds));
  if (duration >= 3600) return `${Math.floor(duration / 3600)}h ${Math.floor((duration % 3600) / 60)}m`;
  return `${Math.floor(duration / 60)}m ${String(duration % 60).padStart(2, '0')}s`;
}

export const reasonLabels: Record<string, string> = {
  earth_shadow: "Satellite in Earth's shadow",
  observer_daylight: 'Sky above darkness threshold',
  no_overlapping_conditions: 'No overlapping sunlight and darkness',
  satellite_sunlit: 'Satellite emerges into sunlight',
  observer_darkness: 'Sky becomes dark enough',
  above_minimum_elevation: 'Crosses minimum elevation',
  below_minimum_elevation: 'Drops below minimum elevation',
  search_window_start: 'Clipped at forecast start',
  search_window_end: 'Clipped at forecast end',
};

export function windowEndLabel(window: ViewingWindow) {
  if (window.end_reasons.includes('earth_shadow')) return "Ends in Earth's shadow";
  if (window.end_reasons.includes('observer_daylight')) return 'Ends as sky brightens';
  if (window.end_reasons.includes('search_window_end')) return 'Clipped at forecast end';
  if (window.start_reasons.includes('satellite_sunlit')) return 'Starts on leaving shadow';
  if (window.start_reasons.includes('observer_darkness')) return 'Starts after twilight threshold';
  if (window.start_reasons.includes('search_window_start')) return 'Clipped at forecast start';
  return 'Sunlit satellite / dark sky';
}

export function skyPoint(elevation: number, azimuth: number) {
  const radius = 82 * (1 - Math.min(90, Math.max(0, elevation)) / 90);
  const angle = azimuth * Math.PI / 180;
  return { x: 110 + Math.sin(angle) * radius, y: 110 - Math.cos(angle) * radius };
}

function icsTime(value: string) {
  return new Date(value).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}
function escapeCalendar(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[,;]/g, match => `\\${match}`);
}
function foldCalendarLine(line: string) {
  const encoder = new TextEncoder();
  let result = '', length = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (length + bytes > 75) { result += '\r\n '; length = 1; }
    result += char; length += bytes;
  }
  return result;
}

export function forecastCalendar(forecast: Forecast, satelliteName: string, locationName: string, createdAt = new Date().toISOString()) {
  const viewing = forecast.visibility_mode === 'potentially_visible';
  const events = forecastEntries(forecast).flatMap(({ interval, pass, window }, index) => {
    const details = [
      `${locationName} (${forecast.observer.latitude_deg.toFixed(4)}, ${forecast.observer.longitude_deg.toFixed(4)}), elevation ${forecast.observer.elevation_m} m.`,
      `Above ${forecast.minimum_elevation_deg} degrees. ${interval.start_direction} to ${interval.end_direction}; maximum elevation ${interval.best_moment.elevation_deg.toFixed(1)} degrees.`,
      `Best moment ${interval.best_moment.timestamp}.`,
      viewing ? `Potentially visible: satellite sunlit and Sun below ${forecast.sun_max_altitude_deg} degrees. Brightness and weather are not evaluated.` : 'Geometric pass; viewing conditions are not guaranteed.',
      window ? `Start: ${window.start_reasons.map(reason => reasonLabels[reason] || reason).join(', ')}. End: ${window.end_reasons.map(reason => reasonLabels[reason] || reason).join(', ')}.` : '',
      `Element epoch ${forecast.element_epoch}; age ${Math.abs(forecast.element_age_days).toFixed(2)} days ${forecast.element_age_days < 0 ? 'ahead' : 'old'} at forecast start, maximum ${forecast.maximum_element_age_days.toFixed(2)} days across the window.${forecast.stale ? ' Stale orbital elements.' : ''}`,
      pass.clipped_start || pass.clipped_end ? 'Pass clipped to the forecast window.' : '',
    ].filter(Boolean).join(' ');
    return ['BEGIN:VEVENT', `UID:${forecast.satellite_id}-${icsTime(interval.start_utc)}-${index}-${viewing ? 'viewing' : 'geometric'}@orbital.local`,
      `DTSTAMP:${icsTime(createdAt)}`, `DTSTART:${icsTime(interval.start_utc)}`, `DTEND:${icsTime(interval.end_utc)}`,
      `SUMMARY:${escapeCalendar(`${satelliteName} ${viewing ? 'viewing opportunity' : 'geometric pass'}`)}`,
      `LOCATION:${escapeCalendar(locationName)}`, `DESCRIPTION:${escapeCalendar(details)}`, 'END:VEVENT'];
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Orbital//Pass Forecast//EN', ...events, 'END:VCALENDAR']
    .map(foldCalendarLine).join('\r\n') + '\r\n';
}
