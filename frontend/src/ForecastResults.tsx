import { useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, Crosshair, Radar } from 'lucide-react';
import type { Forecast, PassInterval, SkySample } from './types';
import { forecastEntries, formatDuration, reasonLabels, skyPoint, windowEndLabel } from './forecast';
import { useTimezone } from './TimezoneContext';

const skyColor = (point: SkySample) => point.potentially_visible === true ? '#57e0d0'
  : point.sunlit === false ? '#637184' : point.sunlit === true && point.observer_dark === false ? '#e8b76a' : '#ef87c6';

function SkyPath({ interval, onGlobe }: { interval: PassInterval; onGlobe: (timestamp: string) => void }) {
  const { time: displayTime, label: zoneLabel, date: displayDate } = useTimezone();
  const path = interval.sky_path;
  const initial = path.findIndex(point => point.timestamp === interval.best_moment.timestamp);
  const [index, setIndex] = useState(Math.max(initial, 0));
  if (!path.length) return null;
  const sample = path[index] || path[0];
  const selected = skyPoint(sample.elevation_deg, sample.azimuth_deg);
  const best = skyPoint(interval.best_moment.elevation_deg, interval.best_moment.azimuth_deg);
  return <section className="sky-path-section" aria-label="Observer sky path">
    <div className="sky-path-heading"><h3>SKY PATH</h3><span>{interval.start_direction}<ArrowRight size={11} />{interval.end_direction}</span></div>
    <svg className="sky-path-chart" viewBox="0 0 220 220" role="img" aria-label={`Sky path from ${interval.start_direction} to ${interval.end_direction}, maximum elevation ${interval.best_moment.elevation_deg.toFixed(1)} degrees`}>
      <title>Observer sky path; center is zenith</title>
      {[82, 54.67, 27.33].map(radius => <circle key={radius} cx="110" cy="110" r={radius} className="sky-grid" />)}
      <path d="M 110 28 V 192 M 28 110 H 192" className="sky-grid" />
      <text x="110" y="17" textAnchor="middle">N</text><text x="204" y="114" textAnchor="middle">E</text><text x="110" y="207" textAnchor="middle">S</text><text x="16" y="114" textAnchor="middle">W</text>
      <text x="114" y="57" className="sky-ring-label">30{'\u00b0'}</text><text x="114" y="84" className="sky-ring-label">60{'\u00b0'}</text>
      {path.slice(1).map((point, i) => {
        const first = skyPoint(path[i].elevation_deg, path[i].azimuth_deg), second = skyPoint(point.elevation_deg, point.azimuth_deg);
        return <line key={point.timestamp} x1={first.x} y1={first.y} x2={second.x} y2={second.y} stroke={skyColor(path[i])} strokeWidth="2" strokeLinecap="round" />;
      })}
      {path.map((point, i) => {
        const projected = skyPoint(point.elevation_deg, point.azimuth_deg);
        return <circle key={point.timestamp} cx={projected.x} cy={projected.y} r="6" fill="transparent" onPointerEnter={() => setIndex(i)} />;
      })}
      <circle cx={best.x} cy={best.y} r="2.8" fill="#edf4f6" />
      <circle cx={selected.x} cy={selected.y} r="4" fill={skyColor(sample)} stroke="#edf4f6" strokeWidth="1" />
    </svg>
    <input type="range" aria-label="Sky path time" min="0" max={path.length - 1} step="1" value={index} onChange={event => setIndex(Number(event.target.value))} />
    <div className="sky-readout"><span className="mono" title={`${displayDate(sample.timestamp)} / ${sample.timestamp}`}>{displayTime(sample.timestamp)} {zoneLabel(sample.timestamp)}</span><span>{sample.elevation_deg.toFixed(1)}{'\u00b0'} / {Math.round(sample.azimuth_deg)}{'\u00b0'} az</span></div>
    <div className="sky-legend">{path.every(point => point.sunlit === null) ? <span><i style={{ background: '#ef87c6' }} />Illumination unknown</span> : <><span><i style={{ background: '#57e0d0' }} />Potentially visible</span><span><i style={{ background: '#e8b76a' }} />Sky too bright</span><span><i style={{ background: '#637184' }} />Shadow</span>{path.some(point => point.sunlit && point.observer_dark && !point.potentially_visible) && <span><i style={{ background: '#ef87c6' }} />Below elevation limit</span>}</>}</div>
    <button className="secondary-button full-width" onClick={() => onGlobe(sample.timestamp)}><Crosshair size={13} />View on globe</button>
  </section>;
}

export function ForecastResults({ forecast, observerName, onNavigate, onGlobe }: {
  forecast: Forecast; observerName: string; onNavigate: (timestamp: string) => void; onGlobe: (timestamp: string) => void;
}) {
  const { time: displayTime, date: displayDate, label: zoneLabel } = useTimezone();
  const entries = useMemo(() => forecastEntries(forecast), [forecast]);
  const [selectedKey, setSelectedKey] = useState('');
  const selected = entries.find(entry => entry.key === selectedKey) || entries[0];
  const viewing = forecast.visibility_mode === 'potentially_visible';
  return <>
    {!entries.length && <div className="empty-state"><Radar size={28} /><strong>{viewing ? 'No viewing opportunities' : 'No passes in this window'}</strong><span>{observerName} / {forecast.geometric_pass_count} geometric passes checked</span>
      {Object.entries(forecast.exclusion_summary).map(([reason, count]) => <span key={reason}>{reasonLabels[reason] || reason}: {count}</span>)}
    </div>}
    {entries.map((entry, index) => {
      const { pass, interval, window } = entry;
      const explanation = window ? windowEndLabel(window) : pass.visibility_status === 'none' ? pass.rejection_reasons.map(reason => reasonLabels[reason] || reason).join(' / ')
        : pass.visibility_status === 'partial' ? `${pass.viewing_windows.length} partial viewing window${pass.viewing_windows.length === 1 ? '' : 's'}`
        : pass.visibility_status === 'full' ? 'Sunlit satellite / dark sky' : 'Illumination not evaluated';
      return <button className={`pass-row ${entry.key === selected?.key ? 'active' : ''}`} key={entry.key} aria-pressed={entry.key === selected?.key} onClick={() => { setSelectedKey(entry.key); onNavigate(interval.best_moment.timestamp); }}>
        <span className="pass-number">{String(index + 1).padStart(2, '0')}</span><span className="pass-copy"><strong>{displayTime(interval.start_utc)}<ArrowRight size={11} />{displayTime(interval.end_utc)}</strong>
          <span className="pass-zone">{zoneLabel(interval.start_utc)}{zoneLabel(interval.end_utc) !== zoneLabel(interval.start_utc) ? ` to ${zoneLabel(interval.end_utc)}` : ''}</span>
          <span>{formatDuration(interval.duration_seconds)} / {interval.start_direction} <ArrowRight size={10} /> {interval.end_direction}</span><span>{displayDate(interval.start_utc)}{displayDate(interval.end_utc) !== displayDate(interval.start_utc) ? ` to ${displayDate(interval.end_utc)}` : ''}{pass.clipped_start || pass.clipped_end ? ' / partial forecast' : ''}</span><span className={`pass-explanation ${window ? 'viewing' : ''}`}>{explanation}</span>
        </span><span className="pass-elevation">{Math.round(interval.best_moment.elevation_deg)}{'\u00b0'}<small>max</small></span><ChevronRight size={13} />
      </button>;
    })}
    {selected && <SkyPath key={selected.key} interval={selected.interval} onGlobe={onGlobe} />}
  </>;
}
