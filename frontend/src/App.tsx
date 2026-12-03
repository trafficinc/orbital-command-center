import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import {
  Orbit, Globe2, Radar, Satellite as SatelliteIcon, Star, Settings2, Search,
  ChevronRight, Crosshair, MapPin, Plus, Minus, RotateCcw, Play, Pause,
  Radio, RefreshCw, Download, X, ArrowUpRight, Menu,
  Check, LocateFixed, Info, AlertTriangle, LoaderCircle, ListFilter,
} from 'lucide-react';
import { Globe } from './Globe';
import { ForecastResults } from './ForecastResults';
import { BundledData } from './BundledData';
import { CatalogFilters } from './CatalogFilters';
import { CatalogResults, CatalogPagination } from './CatalogResults';
import { useCatalog } from './useCatalog';
import { useTimezone } from './TimezoneContext';
import { TimezoneSettings } from './TimezoneSettings';
import { MapSettings } from './MapSettings';
import { NightGroundSettings } from './NightGroundSettings';
import { DEFAULT_NIGHT_GROUND_CLARITY } from './night-ground';
import { LocalDateTimeInput } from './LocalDateTimeInput';
import { localDay, resolveLocalTime } from './timezone';
import type { LocalTimeResolution } from './timezone';
import { DEFAULT_FILTERS, filterRequest, OBJECT_TYPES, PURPOSES } from './catalog-filters';
import { forecastCalendar, forecastEntries } from './forecast';
import { useOrbitalData } from './useOrbitalData';
import { exactAtClock, snapshotCovers } from './orbital-math';
import { CatalogCoverage, DISPLAY_BUDGETS, sampledCoverage, validDisplayBudget } from './CatalogCoverage';
import type { CatalogFilterState, CatalogPage, CatalogStatus, Forecast, Observer, Preferences, Satellite, Track, VisibilityMode } from './types';
import { api, coordinate, displayName, downloadFile, iso, PRESETS } from './utils';

const EMPTY_IDS: string[] = [];

function useStored<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => {
    try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
  });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} }, [key, value]);
  return [value, setValue] as const;
}

function IconButton({ title, children, active = false, className = '', ...rest }: any) {
  return <button type="button" className={`icon-button ${active ? 'active' : ''} ${className}`} aria-label={title} title={title} {...rest}>{children}</button>;
}

function Loading({ text = 'Loading' }: { text?: string }) {
  return <div className="loading-state"><LoaderCircle size={18} className="spin" /><span>{text}</span></div>;
}

export function App() {
  const { zone, time: displayTime, date: displayDate, label: zoneLabel } = useTimezone();
  const [timeEntry, setTimeEntry] = useState<(LocalTimeResolution & { local: string }) | null>(null);
  const [timeChoice, setTimeChoice] = useState<number | null>(null);
  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const [selectedMetadata, setActiveSatellite] = useState<Satellite | undefined>();
  const [selected, setSelected] = useState('25544');
  const activeSatellite = selectedMetadata?.satellite_id === selected ? selectedMetadata : undefined;
  const [track, setTrack] = useState<Track | null>(null);
  const [trackError, setTrackError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const [now, setNow] = useState(Date.now());
  const clock = useRef(now);
  const [clockGeneration, setClockGeneration] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [live, setLive] = useState(true);
  const playback = useRef({ playing, speed, live });
  playback.current = { playing, speed, live };
  const initialized = useRef(false);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useStored<CatalogFilterState>('orbital-catalog-filters', DEFAULT_FILTERS);
  const [storedDisplayBudget, setDisplayBudget] = useStored<number>('orbital-display-budget', 2000);
  const displayBudget = validDisplayBudget(storedDisplayBudget);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favorites, setFavorites] = useStored<string[]>('orbital-favorites', ['25544', '20580']);
  const [observer, setObserver] = useStored<Observer>('orbital-observer', PRESETS[0]);
  const [observerDraft, setObserverDraft] = useState({ lat: String(observer.lat), lon: String(observer.lon), elevation: String(observer.elevation_m ?? 0) });
  const [locationError, setLocationError] = useState('');
  const [pickingLocation, setPickingLocation] = useState(false);
  const [mapFocus, setMapFocus] = useState({ token: 0, lat: 39, lon: -98 });
  const [preferences, setPreferences] = useStored<Preferences>('orbital-preferences', {
    grid: false, lighting: true, trail: true, quality: 'balanced', relief: true, geography: false, coverage: false,
    nightGroundClarity: DEFAULT_NIGHT_GROUND_CLARITY,
  });
  const [tab, setTab] = useState('overview');
  const [view, setView] = useState('mission');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [sheet, setSheet] = useState('');
  const [focusToken, setFocusToken] = useState(0);
  const [resetToken, setResetToken] = useState(0);
  const [zoom, setZoom] = useState({ token: 0, direction: 1 });
  const [fps, setFps] = useState(0);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [forecastBusy, setForecastBusy] = useState(false);
  const [forecastError, setForecastError] = useState('');
  const [minElevation, setMinElevation] = useState(10);
  const [visibilityMode, setVisibilityMode] = useStored<VisibilityMode>('orbital-visibility-mode', 'potentially_visible');
  const [sunMaxAltitude, setSunMaxAltitude] = useStored<number>('orbital-sun-threshold', -6);
  const forecastController = useRef<AbortController | null>(null);
  const refreshBusy = useRef(false);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [bundleError, setBundleError] = useState('');
  const bundleRequestBusy = useRef(false);
  const filterAsOf = filters.max_age_days !== '' ? Math.floor(now / 300000) * 300000 : null;
  const criteria = useMemo(() => filterRequest(filters, query, favoritesOnly ? favorites : null, filterAsOf), [filters, query, favoritesOnly, favorites, filterAsOf]);
  const catalogData = useCatalog(criteria, status?.catalog_revision, displayBudget, refreshStatus);
  const satellites = catalogData.page?.satellites || [];
  const displayReady = !!status?.catalog_revision && !!catalogData.display &&
    catalogData.display.catalog_revision === status.catalog_revision;
  const globeSatellites = useMemo(() => {
    const rows = displayReady ? catalogData.display!.satellites : [];
    return activeSatellite && !rows.some(row => row.satellite_id === selected) ? [...rows, activeSatellite] : rows;
  }, [catalogData.display, displayReady, activeSatellite, selected]);
  const satelliteIds = useMemo(() => globeSatellites.map(satellite => satellite.satellite_id), [globeSatellites]);
  const GROUP_NAMES = useMemo<Record<string, string>>(() => Object.fromEntries((status?.groups || []).map(source => [source.id, source.name])), [status?.groups]);
  const GROUP_COLORS = useMemo<Record<string, string>>(() => Object.fromEntries((status?.groups || []).map(source => [source.id, source.color])), [status?.groups]);
  const orbital = useOrbitalData({ revision: status?.revision, selected, generation: clockGeneration,
    observer, playing, speed, satelliteIds: displayReady ? satelliteIds : EMPTY_IDS }, clock, refreshStatus);
  const snapshot = orbital.snapshot;
  const candidateReading = orbital.reading;
  const reading = candidateReading && orbital.readingGeneration === clockGeneration &&
    candidateReading.satellite_id === selected && candidateReading.revision === status?.revision &&
    candidateReading.observer?.latitude_deg === observer.lat && candidateReading.observer?.longitude_deg === observer.lon &&
    candidateReading.observer?.elevation_m === (observer.elevation_m ?? 0) &&
    (playing || exactAtClock(candidateReading, clock.current, selected, status?.revision)) ? candidateReading : null;
  const orbitalError = connectionError || orbital.bufferError;
  const coverage = sampledCoverage(catalogData.display, snapshot, now, status?.revision);
  const pinnedSelection = Boolean(activeSatellite && displayReady &&
    !catalogData.display!.satellites.some(row => row.satellite_id === selected));

  async function refreshStatus() {
    if (refreshBusy.current) return;
    refreshBusy.current = true;
    try {
      const result = await api<CatalogStatus>('/api/status');
      setStatus(result); setConnectionError('');
    } catch { setConnectionError('Orbital service unavailable. Retrying connection.'); }
    finally { refreshBusy.current = false; }
  }

  useEffect(() => {
    if (!status?.bundle?.updating) return;
    const timer = setInterval(refreshStatus, 1000);
    return () => clearInterval(timer);
  }, [status?.bundle?.updating]);

  useEffect(() => {
    if (!sheet && !timeEntry) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector('.settings-dialog');
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button, input, select, a[href]') || []).filter(element => !element.hasAttribute('disabled'));
    focusable()[0]?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const elements = focusable(), first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    dialog?.addEventListener('keydown', trap as EventListener);
    return () => { dialog?.removeEventListener('keydown', trap as EventListener); previous?.focus(); };
  }, [sheet, Boolean(timeEntry)]);

  useEffect(() => {
    let frame = 0, previous = performance.now(), lastUpdate = previous;
    const tick = (time: number) => {
      const state = playback.current;
      const elapsed = Math.min(time - previous, 1000); previous = time;
      if (state.playing) clock.current = state.live ? Date.now() : clock.current + elapsed * state.speed;
      if (time - lastUpdate >= 250) { setNow(clock.current); lastUpdate = time; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadStatus() {
      if (refreshBusy.current) return;
      refreshBusy.current = true;
      try {
        const result = await api<CatalogStatus>('/api/status', { signal: controller.signal });
        setStatus(result);
        if (!initialized.current) {
          initialized.current = true;
          if (Math.abs(Date.now() - Date.parse(result.recommended_time)) > 86400000) {
            clock.current = Date.parse(result.recommended_time); setNow(clock.current); setLive(false); setClockGeneration(value => value + 1);
          }
        }
        setConnectionError('');
      } catch (error) {
        if (!controller.signal.aborted) setConnectionError('Backend unavailable. Retrying connection.');
      } finally { refreshBusy.current = false; }
    }
    loadStatus();
    const interval = setInterval(loadStatus, 15000);
    return () => { controller.abort(); clearInterval(interval); };
  }, []);

  useEffect(() => {
    if (!status) return;
    const controller = new AbortController();
    setActiveSatellite(undefined);
    api<{ revision: string; catalog_revision: string; satellite: Satellite }>(`/api/catalog/${selected}`, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (result.revision !== status.revision || result.catalog_revision !== status.catalog_revision) { refreshStatus(); return; }
      setActiveSatellite(result.satellite);
    }).catch(async error => {
      if (controller.signal.aborted) return;
      if (/Unknown satellite/.test(error.message)) {
        try {
          const result = await api<CatalogPage>('/api/catalog?limit=1', { signal: controller.signal });
          if (!controller.signal.aborted && result.satellites[0]) setSelected(result.satellites[0].satellite_id);
        } catch { if (!controller.signal.aborted) setConnectionError('Catalog could not be loaded.'); }
      } else setConnectionError('Catalog could not be loaded.');
    });
    return () => controller.abort();
  }, [status?.revision, status?.catalog_revision, selected]);

  const trackWindow = Math.floor(now / 300000);
  useEffect(() => {
    if (!status || !selected || !preferences.trail) { setTrack(null); return; }
    const controller = new AbortController();
    setTrack(null); setTrackError('');
    api<Track>(`/api/satellites/${selected}/track?timestamp=${encodeURIComponent(iso(clock.current))}`, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (result.revision !== status.revision) { refreshStatus(); return; }
        setTrack(result);
      })
      .catch(error => { if (!controller.signal.aborted) setTrackError(error.message); });
    return () => controller.abort();
  }, [selected, trackWindow, clockGeneration, status?.revision, preferences.trail]);

  useEffect(() => { setObserverDraft({ lat: String(observer.lat), lon: String(observer.lon), elevation: String(observer.elevation_m ?? 0) }); setLocationError(''); }, [observer]);

  useEffect(() => {
    setForecast(null); setForecastError('');
    if (tab === 'passes' && selected) predict();
    return () => forecastController.current?.abort();
  }, [tab, selected, observer.lat, observer.lon, observer.elevation_m, minElevation, visibilityMode, sunMaxAltitude, status?.revision]);

  useEffect(() => {
    if (!sheet && !sidebarOpen && !inspectorOpen && !timeEntry) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setSheet(''); setSidebarOpen(false); setInspectorOpen(false); setPickingLocation(false); setTimeEntry(null); }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [sheet, sidebarOpen, inspectorOpen, timeEntry]);

  const filtered = satellites;
  const telemetry = reading ? { latitude: reading.latitude_deg, longitude: reading.longitude_deg,
    altitude: reading.altitude_km, speed: reading.speed_km_s, xyz: reading.ecef_km } : null;
  const failedSelected = snapshot?.errors.find(item => item.satellite_id === selected);
  const elementAge = activeSatellite ? (now - Date.parse(activeSatellite.element_epoch)) / 86400000 : 0;
  const stale = Math.abs(elementAge) > 7;
  const favoritesCount = favorites.length;
  const simulationDate = displayDate(now);
  const day = useMemo(() => localDay(now, zone), [simulationDate, zone]);
  const positionsValid = snapshotCovers(snapshot, now, status?.revision) && Boolean(snapshot?.objects.length);
  const propagationUnavailable = snapshotCovers(snapshot, now, status?.revision) &&
    !positionsValid && Boolean(snapshot?.errors.length);

  function seek(value: number) {
    if (!Number.isFinite(value)) return;
    clock.current = value; setNow(value); setLive(false); setClockGeneration(previous => previous + 1);
  }
  function enterLocalTime(value: string) {
    const result = resolveLocalTime(value, zone);
    if (result.choices.length === 1) { seek(result.choices[0].instant); return; }
    setTimeChoice(null); setTimeEntry({ ...result, local: value });
  }
  function selectSatellite(id: string) {
    setSelected(id); setSidebarOpen(false); setFocusToken(value => value + 1);
  }
  function toggleFavorite(id: string) {
    setFavorites(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]);
  }
  async function exportCatalog() {
    if (exportBusy || !status) return;
    setExportBusy(true); setExportError('');
    try {
      let cursor: string | null = null;
      const rows: Satellite[] = [];
      do {
        const result: CatalogPage = await api('/api/catalog/search', { method: 'POST', signal: AbortSignal.timeout(60000),
          body: JSON.stringify({ ...criteria, limit: 500, cursor, catalog_revision: status.catalog_revision }) });
        if (result.matching > 100000) throw new Error('Export is limited to 100,000 objects. Narrow the filters.');
        rows.push(...result.satellites); cursor = result.next_cursor;
      } while (cursor);
      downloadFile('orbital-catalog.json', JSON.stringify(rows, null, 2));
    } catch (error) { setExportError(error instanceof Error ? error.message : 'Export failed'); }
    finally { setExportBusy(false); }
  }
  function goLive() {
    clock.current = Date.now(); setNow(clock.current); setSpeed(1); setLive(true); setPlaying(true); setClockGeneration(value => value + 1);
  }
  function replay() {
    if (status) seek(Date.parse(status.recommended_time));
    setSpeed(30); setPlaying(true);
  }
  async function refreshCatalog() {
    try {
      const result = await api<CatalogStatus>('/api/catalog/refresh', { method: 'POST' });
      setStatus(result); setSheet('data');
    } catch { setConnectionError('Catalog refresh could not be requested.'); }
  }
  async function updateBundledData() {
    if (bundleRequestBusy.current || !status?.bundle?.enabled || !status.bundle.token) return;
    if (!window.confirm('Update stations.json, visual.json, gps.json, and manifest.json in this checkout?')) return;
    bundleRequestBusy.current = true; setBundleBusy(true); setBundleError('');
    try {
      const result = await api<CatalogStatus>('/api/catalog/bundle', { method: 'POST',
        headers: { 'X-Bundle-Token': status.bundle.token } });
      setStatus(result);
    } catch (error) { setBundleError(error instanceof Error ? error.message : 'Bundle update could not be requested.'); }
    finally { bundleRequestBusy.current = false; setBundleBusy(false); }
  }
  async function predict() {
    forecastController.current?.abort();
    const controller = new AbortController(); forecastController.current = controller;
    setForecastBusy(true); setForecastError(''); setForecast(null);
    try {
      const result = await api<Forecast>('/api/passes', { method: 'POST', signal: controller.signal,
        body: JSON.stringify({ satellite_id: selected, lat: observer.lat, lon: observer.lon,
          start: iso(clock.current), hours: 24, min_elevation_deg: minElevation,
          visibility_mode: visibilityMode, sun_max_altitude_deg: sunMaxAltitude,
          observer_elevation_m: observer.elevation_m ?? 0 }),
      });
      if (!controller.signal.aborted) {
        if (status && result.revision !== status.revision) { refreshStatus(); return; }
        setForecast(result);
      }
    } catch (error) { if (!controller.signal.aborted) setForecastError(error instanceof Error ? error.message : 'Pass prediction failed.'); }
    finally { if (!controller.signal.aborted) setForecastBusy(false); }
  }
  function commitObserver(event: FormEvent) {
    event.preventDefault();
    const lat = Number(observerDraft.lat), lon = Number(observerDraft.lon), elevation = Number(observerDraft.elevation);
    if (!observerDraft.lat.trim() || !observerDraft.lon.trim() || !observerDraft.elevation.trim() || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(elevation) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || elevation < -500 || elevation > 9000) {
      setLocationError('Enter valid coordinates and elevation (-500 to 9000 m).'); return;
    }
    setObserver({ lat, lon, elevation_m: elevation, name: 'Custom location' }); setLocationError('');
  }
  function geolocate() {
    if (!navigator.geolocation) { setLocationError('Location is unavailable in this browser.'); return; }
    navigator.geolocation.getCurrentPosition(position => {
      setObserver({ lat: position.coords.latitude, lon: position.coords.longitude, name: 'Current location' });
    }, () => setLocationError('Location access unavailable. Choose a city or coordinates.'), { timeout: 10000 });
  }
  function exportPasses() {
    if (!forecast || !activeSatellite || forecast.satellite_id !== selected) return;
    downloadFile(`orbital-${selected}-${forecast.visibility_mode === 'potentially_visible' ? 'viewing' : 'passes'}.ics`, forecastCalendar(forecast, activeSatellite.name, observer.name), 'text/calendar');
  }
  function navigateForecast(timestamp: string, showGlobe = false) {
    seek(Date.parse(timestamp)); setPlaying(false); setFocusToken(value => value + 1); setView('mission');
    if (showGlobe) setInspectorOpen(false);
  }

  const satelliteList = <>
    <div className="sidebar-heading"><div><span className="eyebrow">CATALOG</span><h2>{favoritesOnly ? 'Watchlist' : 'Tracked objects'}</h2></div><span className="count-box">{catalogData.page?.matching ?? '--'}</span>
      <IconButton title="Close catalog" className="mobile-only" onClick={() => setSidebarOpen(false)}><X size={17} /></IconButton>
    </div>
    <label className="search-field"><Search size={16} /><input aria-label="Search satellites" placeholder="Search name or NORAD ID" value={query} onChange={event => setQuery(event.target.value)} />
      {query && <IconButton title="Clear search" onClick={() => setQuery('')}><X size={13} /></IconButton>}
    </label>
    <CatalogFilters filters={filters} onChange={setFilters} groups={status?.groups || []} query={query} clearQuery={() => { setQuery(''); setFavoritesOnly(false); }} />
    <CatalogCoverage loaded={status?.count} matching={catalogData.display?.matching ?? catalogData.page?.matching}
      {...coverage} truncated={Boolean(catalogData.display?.truncated)} pinned={pinnedSelection}
      budget={displayBudget} onBudget={setDisplayBudget} />
    {catalogData.busy && <Loading text="Loading catalog" />}
    {catalogData.error && <div className="notice error-notice" role="alert">{catalogData.error}</div>}
    {!catalogData.busy && catalogData.page?.matching === 0 && <div className="empty-state"><strong>No matching objects</strong></div>}
    <CatalogResults rows={filtered} page={catalogData.page} selected={selected} favorites={favorites} names={GROUP_NAMES} colors={GROUP_COLORS} onSelect={selectSatellite} onFavorite={toggleFavorite} />
    <CatalogPagination page={catalogData.page} busy={catalogData.busy} previous={catalogData.previous} next={catalogData.next} hasPrevious={catalogData.hasPrevious} />
    <div className="catalog-footer"><div><span className="status-dot" /><span>{status?.mode === 'custom' ? 'Local TLE elements' : 'OMM orbital elements'}</span><IconButton title="Catalog data details" onClick={() => setSheet('data')}><Info size={14} /></IconButton></div>
      <span>{status?.mode === 'snapshot' ? 'Bundled snapshot' : status?.mode === 'custom' ? 'Local TLE catalog' : 'Persistent cache'}<span className="mono">{status?.count || 0} objects</span></span>
    </div>
  </>;

  const inspector = <>
    <div className="inspector-heading"><span className="eyebrow">OBJECT INSPECTOR</span><IconButton title="Close inspector" className="mobile-only" onClick={() => setInspectorOpen(false)}><X size={17} /></IconButton>
      <IconButton title="Export satellite telemetry" disabled={!reading} onClick={() => downloadFile(`orbital-${selected}.json`, JSON.stringify({ satellite: activeSatellite, interpolated: false, ...reading }, null, 2))}><Download size={15} /></IconButton>
    </div>
    <div className="object-identity"><div className="object-symbol"><SatelliteIcon size={23} strokeWidth={1.5} /></div><div><span className="eyebrow">NORAD {selected}</span><h2>{displayName(activeSatellite)}</h2><span className="subtle">{activeSatellite?.name}</span></div></div>
    <div className="object-status"><span className={`status-dot ${stale || !telemetry ? 'amber' : ''}`} />{failedSelected ? 'Propagation unavailable' : !telemetry ? 'Updating position' : stale ? 'Elements out of date' : 'Orbit propagated'}<span>{activeSatellite ? GROUP_NAMES[activeSatellite.group] : 'Loading'}</span></div>
    <div className="inspector-tabs" role="tablist" aria-label="Satellite details"><button role="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}>Overview</button><button role="tab" aria-selected={tab === 'passes'} onClick={() => setTab('passes')}>Pass forecast</button></div>
    <div className="inspector-body">
      {tab === 'overview' ? <>
        {failedSelected && <div className="notice error-notice"><AlertTriangle size={16} />{failedSelected.error}</div>}
        {orbital.readingError && <div className="notice error-notice" role="alert">{orbital.readingError}</div>}
        <div className="reading-stamp"><span className={`status-dot ${!reading ? 'amber' : ''}`} /><span>{reading ? 'Exact sample' : 'Synchronizing reading'}</span><span className="mono" title={reading ? `${displayDate(reading.timestamp)} / ${zone} / ${reading.timestamp}` : undefined}>{reading ? `${displayTime(reading.timestamp)} ${zoneLabel(reading.timestamp)}` : '--'}</span></div>
        <section className="parameter-section classification-readings"><h3>CLASSIFICATION</h3><dl>
          <div><dt>Object type</dt><dd>{OBJECT_TYPES[activeSatellite?.object_type || 'unknown']}</dd></div>
          <div><dt>Purpose</dt><dd>{(activeSatellite?.purposes?.length ? activeSatellite.purposes : ['unknown']).map(value => PURPOSES[value]).join(', ')}</dd></div>
        </dl>{activeSatellite?.classification_conflict && <div className="notice">Conflicting object-type evidence; type is Unknown.</div>}
        {activeSatellite?.classification_sources?.map((evidence, index) => <a className="classification-evidence" key={index} href={evidence.source.url} target="_blank" rel="noreferrer">{evidence.source.name}<span>{evidence.classified_at}</span><ArrowUpRight size={11} /></a>)}
        </section>
        <div className="telemetry-primary"><div><span className="eyebrow">ALTITUDE</span><strong>{telemetry ? telemetry.altitude.toFixed(1) : '---'}<small>km</small></strong></div><div><span className="eyebrow">ORBITAL SPEED</span><strong>{telemetry ? telemetry.speed.toFixed(2) : '---'}<small>km/s</small></strong></div></div>
        <div className="coordinates"><div><span>Latitude</span><strong>{telemetry ? coordinate(telemetry.latitude) : 'Updating'}</strong></div><div><span>Longitude</span><strong>{telemetry ? coordinate(telemetry.longitude, false) : 'Updating'}</strong></div></div>
        <div className="action-row"><button className="primary-button" disabled={!telemetry} onClick={() => setFocusToken(value => value + 1)}><Crosshair size={15} />Locate object</button><IconButton title="Watch selected satellite" active={favorites.includes(selected)} onClick={() => toggleFavorite(selected)}><Star size={17} fill={favorites.includes(selected) ? 'currentColor' : 'none'} /></IconButton></div>
        <section className="parameter-section observer-readings"><h3>OBSERVER GEOMETRY</h3><dl>
          <div><dt>Elevation</dt><dd>{reading?.observer ? reading.observer.elevation_deg.toFixed(2) : '--'}<span> deg</span></dd></div>
          <div><dt>Azimuth</dt><dd>{reading?.observer ? reading.observer.azimuth_deg.toFixed(2) : '--'}<span> deg</span></dd></div>
          <div><dt>Slant range</dt><dd>{reading?.observer ? reading.observer.range_km.toFixed(1) : '--'}<span> km</span></dd></div>
          <div><dt>Illumination</dt><dd>{reading?.sunlit === true ? 'Sunlit' : reading?.sunlit === false ? "Earth's shadow" : 'Unknown'}</dd></div>
          <div><dt>Sun altitude</dt><dd>{reading?.observer?.sun_altitude_deg != null ? reading.observer.sun_altitude_deg.toFixed(2) : '--'}<span> deg</span></dd></div>
        </dl></section>
        <section className="parameter-section"><h3>ORBITAL PARAMETERS</h3><dl>
          <div><dt>Inclination</dt><dd>{activeSatellite?.inclination_deg.toFixed(2) ?? '--'}<span> deg</span></dd></div>
          <div><dt>Orbital period</dt><dd>{activeSatellite?.period_minutes.toFixed(1) ?? '--'}<span> min</span></dd></div>
          <div><dt>Orbit regime</dt><dd>{activeSatellite ? activeSatellite.period_minutes < 128 ? 'Low Earth orbit' : activeSatellite.period_minutes < 1000 ? 'Medium Earth orbit' : 'High Earth orbit' : '--'}</dd></div>
          <div><dt>Element age</dt><dd className={stale ? 'amber-text' : ''}>{Math.abs(elementAge).toFixed(1)}<span> days {elementAge < 0 ? 'ahead' : 'old'}</span></dd></div>
        </dl></section>
        <section className="parameter-section"><h3>ELEMENT EPOCH</h3><div className="epoch-time mono">{activeSatellite ? displayDate(activeSatellite.element_epoch) : '--'}<span>{activeSatellite ? `${displayTime(activeSatellite.element_epoch)} ${zoneLabel(activeSatellite.element_epoch)}` : '--'}</span></div>
          {stale && <div className="notice"><AlertTriangle size={15} />Predictions use stale orbital elements.</div>}
        </section>
        <section className="observer-summary"><div><MapPin size={16} /><span>OBSERVER</span><button className="text-button" onClick={() => setTab('passes')}>Change<ChevronRight size={13} /></button></div><strong>{observer.name}</strong><span className="mono">{coordinate(observer.lat)} / {coordinate(observer.lon, false)}</span></section>
        {trackError && <div className="notice">{trackError}</div>}
      </> : <>
        <div className="observer-control"><label className="field-label" htmlFor="observer-city">OBSERVER LOCATION</label><div className="city-control"><MapPin size={16} /><select id="observer-city" value={PRESETS.some(place => place.name === observer.name) ? observer.name : 'custom'} onChange={event => {
          const preset = PRESETS.find(place => place.name === event.target.value); if (preset) setObserver(preset);
        }}>{PRESETS.map(place => <option key={place.name}>{place.name}</option>)}<option value="custom">{PRESETS.some(place => place.name === observer.name) ? 'Custom location' : observer.name}</option></select>
          <IconButton title="Use current location" onClick={geolocate}><LocateFixed size={15} /></IconButton>
        </div><form onSubmit={commitObserver} className="coordinate-form"><label>Latitude<input type="number" step="any" min="-90" max="90" value={observerDraft.lat} onChange={event => setObserverDraft(previous => ({ ...previous, lat: event.target.value }))} required /></label>
          <label>Longitude<input type="number" step="any" min="-180" max="180" value={observerDraft.lon} onChange={event => setObserverDraft(previous => ({ ...previous, lon: event.target.value }))} required /></label>
          <label className="observer-elevation">Elevation / WGS84 m<input type="number" aria-label="Observer elevation" step="any" min="-500" max="9000" value={observerDraft.elevation} onChange={event => setObserverDraft(previous => ({ ...previous, elevation: event.target.value }))} required /></label>
          <button className="secondary-button" type="submit"><Check size={13} />Set location</button><button className={`secondary-button ${pickingLocation ? 'active' : ''}`} type="button" onClick={() => { setPickingLocation(value => !value); setInspectorOpen(false); setView('mission'); }}><MapPin size={13} />Pick on globe</button>
        </form>{locationError && <p className="error-text" role="alert">{locationError}</p>}
        <div className="visibility-selector" role="group" aria-label="Forecast mode"><button type="button" aria-pressed={visibilityMode === 'geometric'} onClick={() => setVisibilityMode('geometric')}>All passes</button><button type="button" aria-pressed={visibilityMode === 'potentially_visible'} onClick={() => setVisibilityMode('potentially_visible')}>Viewing opportunities</button></div>
        <div className="forecast-options"><label>Min. elevation<select aria-label="Minimum elevation" value={minElevation} onChange={event => setMinElevation(Number(event.target.value))}>{[0, 10, 20, 30, 60].map(value => <option key={value} value={value}>{value}{'\u00b0'}</option>)}</select></label><label>Sun below<select aria-label="Darkness threshold" value={sunMaxAltitude} onChange={event => setSunMaxAltitude(Number(event.target.value))}>{[0, -6, -12, -18].map(value => <option key={value} value={value}>{value}{'\u00b0'}</option>)}</select></label></div>
        <div className="forecast-search-window"><span>Search window</span><strong>Next 24 hours</strong></div>
        <button className="primary-button full-width" onClick={predict} disabled={forecastBusy}>{forecastBusy ? <LoaderCircle size={15} className="spin" /> : <Radar size={15} />}Predict passes</button></div>
        <div className="forecast-heading"><h3>{visibilityMode === 'potentially_visible' ? 'VIEWING OPPORTUNITIES' : 'UPCOMING PASSES'}</h3><IconButton title="Export passes to calendar" disabled={!forecast || !forecastEntries(forecast).length || forecast.satellite_id !== selected} onClick={exportPasses}><Download size={15} /></IconButton></div>
        <div className="forecast-disclaimer"><span className="object-dot amber" />{visibilityMode === 'potentially_visible' ? 'Potentially visible / brightness & weather unknown' : forecast?.visibility_evaluated === false ? 'Geometric passes / illumination unavailable' : 'Geometric passes / sunlight & darkness checks'}</div>
        {forecast && <span className="forecast-window">From {displayDate(forecast.start_utc)}, {displayTime(forecast.start_utc, false)} {zoneLabel(forecast.start_utc)}</span>}
        {forecastBusy && <Loading text="Calculating passes" />}
        {forecastError && <div className="notice error-notice" role="alert">{forecastError}</div>}
        {forecast?.stale && <div className="notice"><AlertTriangle size={15} />Forecast uses stale orbital elements.</div>}
        {forecast && <ForecastResults key={`${forecast.satellite_id}-${forecast.start_utc}-${forecast.visibility_mode}`} forecast={forecast} observerName={observer.name} onNavigate={timestamp => navigateForecast(timestamp)} onGlobe={timestamp => navigateForecast(timestamp, true)} />}
      </>}
    </div>
    <div className="inspector-footer"><span className="mono" title={reading?.timestamp}>{reading ? `${displayTime(reading.timestamp)} ${zoneLabel(reading.timestamp)}` : 'UPDATING'}</span><span>ITRS / WGS84</span></div>
  </>;

  return <div className="app-shell" data-simulation-utc={iso(now)} data-clock-generation={clockGeneration} data-timezone={zone}>
    <header className="app-header"><a className="brand" href="/" aria-label="Orbital command center"><Orbit size={30} strokeWidth={1.3} /><span>ORBITAL<small>COMMAND CENTER</small></span></a>
      <nav className="primary-nav" aria-label="Main navigation"><button className={view === 'mission' && tab === 'overview' ? 'active' : ''} onClick={() => { setView('mission'); setTab('overview'); }}><Globe2 size={15} />Mission control</button>
        <button className={view === 'mission' && tab === 'passes' ? 'active' : ''} onClick={() => { setView('mission'); setTab('passes'); setInspectorOpen(true); }}><Radar size={15} />Pass forecast</button>
        <button className={view === 'catalog' ? 'active' : ''} onClick={() => setView('catalog')}><SatelliteIcon size={15} />Catalog</button></nav>
      <div className="header-meta"><button className="data-source" onClick={() => setSheet('data')}><span className={`status-dot ${status?.mode === 'snapshot' ? 'amber' : ''}`} /><span>{status?.mode === 'snapshot' ? 'DATA SNAPSHOT' : status?.mode === 'custom' ? 'LOCAL CATALOG' : 'CATALOG CONNECTED'}</span><ChevronRight size={12} /></button><div className="header-clock mono" title={zone}>{displayTime(now)}<span>{zoneLabel(now)}</span></div></div>
    </header>
    <div className="workspace">
      <nav className="tool-rail" aria-label="Workspace tools"><IconButton title="Mission control" active={view === 'mission' && !favoritesOnly} onClick={() => { setView('mission'); setFavoritesOnly(false); }}><Globe2 size={21} /></IconButton>
        <IconButton title="Satellite catalog" active={view === 'catalog'} onClick={() => setView('catalog')}><SatelliteIcon size={21} /></IconButton>
        <IconButton title={`Watchlist (${favoritesCount})`} active={favoritesOnly} onClick={() => { setFavoritesOnly(value => !value); setSidebarOpen(true); }}><Star size={20} /></IconButton>
        <div className="rail-spacer" /><IconButton title="Data sources" onClick={() => setSheet('data')}><Info size={19} /></IconButton><IconButton title="Display settings" onClick={() => setSheet('settings')}><Settings2 size={20} /></IconButton>
      </nav>
      {(sidebarOpen || inspectorOpen) && <button className="mobile-scrim" aria-label="Close side panel" onClick={() => { setSidebarOpen(false); setInspectorOpen(false); }} />}
      <aside className={`catalog-sidebar ${sidebarOpen ? 'mobile-open' : ''}`}>{satelliteList}</aside>
      <main className="main-workspace">
        <div className="scene-header"><div><span className="eyebrow">{view === 'catalog' ? 'OBJECT DIRECTORY' : 'EARTH ORBIT'}</span><h1>{view === 'catalog' ? 'Satellite catalog' : 'Global view'}<span>{view === 'catalog' ? catalogData.page?.matching ?? '--' : '3D'}</span></h1></div><div className="scene-actions">
          <IconButton title="Open catalog" className="mobile-only" onClick={() => { setSidebarOpen(true); setInspectorOpen(false); }}><Menu size={17} /></IconButton>
          <button className="observer-chip" onClick={() => { setTab('passes'); setInspectorOpen(true); }}><MapPin size={13} /><span>{observer.name}</span><ChevronRight size={12} /></button>
          <IconButton title="Display settings" className="mobile-only" onClick={() => setSheet('settings')}><Settings2 size={16} /></IconButton>
          <IconButton title="Refresh catalog" onClick={refreshCatalog}><RefreshCw size={15} className={status?.updating ? 'spin' : ''} /></IconButton>
        </div></div>
        {view === 'mission' ? <>
          <Globe mapFocus={mapFocus} clock={clock} snapshot={snapshot} reading={reading} playing={playing} revision={status?.revision} satellites={globeSatellites} groupColors={GROUP_COLORS} selected={selected} track={track} observer={observer} preferences={preferences} focusToken={focusToken} resetToken={resetToken} zoom={zoom} pickingLocation={pickingLocation} onSelect={id => { selectSatellite(id); setInspectorOpen(true); }} onPickLocation={(lat, lon) => { setObserver({ lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)), name: 'Globe location' }); setPickingLocation(false); setTab('passes'); setInspectorOpen(true); }} onFps={setFps} />
          <div className="scene-corner top-left"><span className="tiny-label">PROPAGATION</span><div className="live-indicator"><span className={`status-dot ${!positionsValid ? 'amber' : ''}`} />{positionsValid ? playing ? 'Running' : 'Paused' : propagationUnavailable ? 'Unavailable' : 'Synchronizing'}</div></div>
          <div className="scene-corner top-right"><strong className="mono">{coverage.displayed.toLocaleString()}</strong><span className="tiny-label">DISPLAYED / {catalogData.display?.matching?.toLocaleString() ?? '--'} MATCHING</span>
            {catalogData.display?.truncated && <span className="tiny-label amber-text">BUDGET LIMIT</span>}
            {pinnedSelection && <span className="tiny-label">+ SELECTED OBJECT</span>}</div>
          {pickingLocation && <div className="map-pick-banner"><MapPin size={15} />Select observer location<IconButton title="Cancel location selection" onClick={() => setPickingLocation(false)}><X size={14} /></IconButton></div>}
          {orbitalError && <div className="connection-banner" role="alert"><AlertTriangle size={15} />{orbitalError}</div>}
          {!positionsValid && !orbitalError && !propagationUnavailable && <div className="scene-loading"><Loading text="Synchronizing orbital buffer" /></div>}
          <div className="scene-legend">{status?.groups.map(source => <span key={source.id}><i style={{ background: source.color }} />{source.name}</span>)}{preferences.trail && <><span><i className="trail-line" />Future orbit</span><span><i className="trail-line past-line" />Past orbit</span>{track?.sunlit && <span><i className="trail-line shadow-line" />Shadow</span>}</>}{preferences.coverage && <><span title="Spherical Earth, zero-elevation geometric footprint; not observing visibility"><i className="trail-line footprint-line" />Footprint · spherical 0°</span><span title="Observer zero-elevation plane at the selected satellite’s geocentric altitude"><i className="trail-line horizon-line" />Observer horizon · 0°</span></>}</div>
          <div className="scene-toolbar"><IconButton title="Zoom in" onClick={() => setZoom(previous => ({ token: previous.token + 1, direction: 1 }))}><Plus size={18} /></IconButton><IconButton title="Zoom out" onClick={() => setZoom(previous => ({ token: previous.token + 1, direction: -1 }))}><Minus size={18} /></IconButton><span /><IconButton title="Reset camera" onClick={() => setResetToken(value => value + 1)}><RotateCcw size={16} /></IconButton><IconButton title="Locate selected satellite" disabled={!telemetry} onClick={() => setFocusToken(value => value + 1)}><Crosshair size={17} /></IconButton></div>
          <button className="mobile-object-summary" onClick={() => { setInspectorOpen(true); setSidebarOpen(false); }}><SatelliteIcon size={18} /><span><strong>{activeSatellite?.name || 'Selected object'}</strong><small>{telemetry ? `${telemetry.altitude.toFixed(1)} km` : 'Updating'}</small></span><ChevronRight size={16} /></button>
        </> : <div className="catalog-directory"><div className="directory-summary"><span>{catalogData.page?.matching ?? '--'} matching / {status?.count ?? '--'} total</span><button className="secondary-button" disabled={exportBusy || !catalogData.page} onClick={exportCatalog}><Download size={14} />{exportBusy ? 'Exporting' : 'Export catalog'}</button></div>
          {exportError && <div className="notice error-notice" role="alert">{exportError}</div>}
          <CatalogResults table rows={filtered} page={catalogData.page} selected={selected} favorites={favorites} names={GROUP_NAMES} colors={GROUP_COLORS} onSelect={id => { selectSatellite(id); setView('mission'); }} onFavorite={toggleFavorite} />
          <CatalogPagination page={catalogData.page} busy={catalogData.busy} previous={catalogData.previous} next={catalogData.next} hasPrevious={catalogData.hasPrevious} />
          {!catalogData.busy && catalogData.page?.matching === 0 && <div className="empty-state">No matching objects</div>}</div>}
      </main>
      <aside className={`object-inspector ${inspectorOpen ? 'mobile-open' : ''}`} data-reading-utc={reading?.timestamp || ''} data-reading-id={reading?.satellite_id || ''} data-reading-revision={reading?.revision || ''}>{inspector}</aside>
    </div>
    <section className="timeline" aria-label="Simulation timeline"><div className="timeline-transport"><IconButton title={playing ? 'Pause simulation' : 'Play simulation'} active={playing} onClick={() => { if (playing && live) setLive(false); setPlaying(value => !value); }}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</IconButton>
      <select aria-label="Playback speed" value={speed} onChange={event => { setSpeed(Number(event.target.value)); setLive(false); }}>{[1, 10, 30, 60].map(value => <option key={value} value={value}>{value}\u00d7</option>)}</select><div className="timeline-date" title={`Date and time in ${zone}`}><span>{displayDate(now)}</span><strong className="mono">{displayTime(now)}<small>{zoneLabel(now)}</small></strong><LocalDateTimeInput className="compact-date-input" label="Change simulation date" instant={now} zone={zone} onChange={enterLocalTime} /></div></div>
      <div className="timeline-scrubber"><input type="range" aria-label="Simulation time" aria-valuetext={`${displayDate(now)} ${displayTime(now)} ${zoneLabel(now)}`} min={0} max={day.seconds - 1} step={1} value={Math.floor((now - day.start) / 1000)} onChange={event => seek(day.start + Number(event.target.value) * 1000)} style={{ '--progress': `${((now - day.start) / (day.end - day.start)) * 100}%` } as React.CSSProperties} /><div className="timeline-ticks">{day.ticks.map((tick, index) => <span key={index} title={`${displayDate(tick.timestamp)} ${zoneLabel(tick.timestamp)}`}>{tick.label}</span>)}</div></div>
      <div className="timeline-actions"><label className="date-control" title={`Date and time in ${zone}`}><LocalDateTimeInput label="Simulation date and time" instant={now} zone={zone} onChange={enterLocalTime} /></label><button className="secondary-button replay-button" onClick={replay}><RotateCcw size={13} />Replay</button><button className={`live-button ${live ? 'active' : ''}`} onClick={goLive} aria-pressed={live}><Radio size={14} />Live</button></div>
    </section>
    <footer className="status-bar"><div><span className={`status-dot ${connectionError || !status ? 'amber' : ''}`} /><span>{connectionError ? 'Connection interrupted' : status ? 'Orbital engine ready' : 'Connecting to engine'}</span><span className="status-divider" /><span>{status?.count ?? '--'} catalog objects</span>{snapshot?.errors.length ? <span className="amber-text">{snapshot.errors.length} propagation errors</span> : null}</div><div><span className="mono">{view === 'mission' && fps ? fps : '--'} FPS</span><span className="status-divider" /><span>SGP4 / WGS84</span><button onClick={() => setSheet('data')}>Data & credits<ArrowUpRight size={11} /></button></div></footer>
    {sheet && <div className="modal-backdrop" onClick={() => setSheet('')}><section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onClick={event => event.stopPropagation()}><div className="dialog-heading"><h2 id="dialog-title">{sheet === 'settings' ? 'Display settings' : 'Data & credits'}</h2><IconButton title="Close dialog" onClick={() => setSheet('')}><X size={19} /></IconButton></div>
      {sheet === 'settings' ? <div className="dialog-body">{[['grid', 'Geographic grid'], ['lighting', 'Day / night lighting'], ['relief', 'Terrain shading'], ['offlineDetail', 'Offline map detail'], ['satelliteClustering', 'Group distant satellites'], ['coverage', 'Geometric footprint & horizon'], ['trail', 'Selected orbital track']].map(([key, name]) => <label className="setting-row" key={key}><span>{name}</span><input type="checkbox" checked={(preferences[key as keyof Preferences] ?? (key === 'relief' || key === 'offlineDetail' || key === 'satelliteClustering')) as boolean} onChange={event => setPreferences(previous => ({ ...previous, [key]: event.target.checked }))} /></label>)}<label className="setting-row"><span>Rendering quality</span><select value={preferences.quality} onChange={event => setPreferences(previous => ({ ...previous, quality: event.target.value }))}><option value="low">Low</option><option value="balanced">Balanced</option><option value="high">High</option></select></label>
        <label className="setting-row"><span>View map region</span><select aria-label="View map region" value="" onChange={event => {
          const regions: Record<string, [number, number]> = { us: [39, -98], canada: [60, -102], europe: [50.5, 10] };
          const region = regions[event.target.value];
          if (region) { setMapFocus(previous => ({ token: previous.token + 1, lat: region[0], lon: region[1] })); setSheet(''); }
        }}><option value="" disabled>Choose a region</option><option value="us">United States</option><option value="canada">Canada</option><option value="europe">Europe</option></select></label>
        <MapSettings preferences={preferences} onChange={patch => setPreferences(previous => ({ ...previous, ...patch }))} />
        <NightGroundSettings value={preferences.nightGroundClarity} disabled={!preferences.lighting} onChange={nightGroundClarity => setPreferences(previous => ({ ...previous, nightGroundClarity }))} />
        <label className="setting-row"><span>Globe object budget</span><select aria-label="Globe object budget in settings" value={displayBudget} onChange={event => setDisplayBudget(Number(event.target.value))}>{DISPLAY_BUDGETS.map(value => <option key={value} value={value}>{value.toLocaleString()}</option>)}</select></label><TimezoneSettings /></div>
      : <div className="dialog-body"><div className="source-heading"><span className="status-dot amber" /><strong>{status?.mode === 'snapshot' ? 'Bundled orbital data' : status?.mode === 'custom' ? 'Local TLE catalog' : 'Cached orbital catalog'}</strong></div>
        {status?.groups.map(source => <div className="source-row" key={source.id}><span>{source.name}</span><span>{displayDate(source.fetched_at)}<small>{displayTime(source.fetched_at)} {zoneLabel(source.fetched_at)}</small></span></div>)}
        {status?.next_refresh_utc && <div className="source-row"><span>Next refresh eligible</span><span>{displayDate(status.next_refresh_utc)}<small>{displayTime(status.next_refresh_utc)} {zoneLabel(status.next_refresh_utc)}</small></span></div>}
        <p>{status?.mode === 'custom' ? 'Local TLE catalog is active.' : status?.update_mode === 'manual' ? 'Manual updates: repository JSON is active. Update the data files, then restart the backend.' : status?.offline ? 'Offline mode is enabled.' : 'GP downloads are cached for two hours.'} Element age is reported for each object.</p>{status?.last_error && <div className="notice">Upstream refresh unavailable. Retaining cached elements.</div>}
        <BundledData bundle={status?.bundle} busy={bundleBusy} error={bundleError} onUpdate={updateBundledData} />
        <div className="credit-links"><a href="https://celestrak.org/" target="_blank" rel="noreferrer">Orbital elements · CelesTrak<ArrowUpRight size={13} /></a><a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noreferrer">Night imagery & normal map · Solar System Scope / INOVE<ArrowUpRight size={13} /></a><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">Night imagery & normal map license · CC BY 4.0<ArrowUpRight size={13} /></a><a href="https://ssd.jpl.nasa.gov/planets/eph_export.html" target="_blank" rel="noreferrer">Solar ephemeris · NASA JPL DE421<ArrowUpRight size={13} /></a></div>
        <div className="credit-links"><a href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/" target="_blank" rel="noreferrer">Day imagery · NASA Blue Marble, June 2004<ArrowUpRight size={13} /></a><a href="/assets/maps/ATTRIBUTION.txt" target="_blank" rel="noreferrer">Offline terrain · Mapzen & elevation data contributors<ArrowUpRight size={13} /></a><a href="https://www.naturalearthdata.com/about/terms-of-use/" target="_blank" rel="noreferrer">Country names, borders & coasts · Natural Earth (public domain)<ArrowUpRight size={13} /></a></div>
        <div className="dialog-footer"><span className="mono">REV {status?.revision.slice(0, 8) || '--'}</span><button className="secondary-button" onClick={() => { setSheet(''); replay(); }}><RotateCcw size={14} />Replay snapshot</button></div>
      </div>}
    </section></div>}
    {timeEntry && <div className="modal-backdrop" onClick={() => setTimeEntry(null)}><section className="settings-dialog time-entry-dialog" role="dialog" aria-modal="true" aria-labelledby="time-entry-title" onClick={event => event.stopPropagation()}>
      <div className="dialog-heading"><h2 id="time-entry-title">{timeEntry.error ? 'Time unavailable' : 'Repeated local time'}</h2><IconButton title="Close time dialog" onClick={() => setTimeEntry(null)}><X size={19} /></IconButton></div>
      <div className="dialog-body"><p className="local-time-summary mono">{timeEntry.local.replace('T', ' ')}<span>{zone}</span></p>
        {timeEntry.error ? <div className="notice error-notice" role="alert">{timeEntry.error}</div> : <>
          <fieldset className="time-occurrences"><legend>Occurrence</legend>{timeEntry.choices.map(choice => <label key={choice.instant}><input type="radio" name="local-time-occurrence" checked={timeChoice === choice.instant} onChange={() => setTimeChoice(choice.instant)} /><span>{choice.label}</span></label>)}</fieldset>
          <button className="primary-button" disabled={timeChoice === null} onClick={() => { if (timeChoice !== null) seek(timeChoice); setTimeEntry(null); }}><Check size={14} />Apply time</button>
        </>}
      </div></section></div>}
  </div>;
}
