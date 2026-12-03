import { RotateCcw } from 'lucide-react';
import type { Preferences } from './types';
import { DEFAULT_MAP_CONTRAST, mapContrast, mapLayers } from './map-labels';

export function MapSettings({ preferences, onChange }: { preferences: Preferences; onChange: (patch: Partial<Preferences>) => void }) {
  const layers = mapLayers(preferences), percent = Math.round(mapContrast(preferences.mapContrast) * 100);
  return <>
    {([['countryBorders', 'Country borders'], ['countryNames', 'Country names'], ['coastlines', 'Coastlines'], ['cityNames', 'City names']] as const)
      .map(([key, name]) => <label className="setting-row" key={key}><span>{name}</span><input type="checkbox"
        checked={layers[key]} onChange={event => onChange({ [key]: event.target.checked })} /></label>)}
    <div className="night-ground-setting">
      <div className="night-ground-heading"><label htmlFor="map-contrast">Map contrast</label><output htmlFor="map-contrast" className="mono">{percent}%</output></div>
      <div className="night-ground-controls"><input id="map-contrast" type="range" min={0} max={100} step={1} value={percent}
        aria-valuetext={`${percent}%`} onChange={event => onChange({ mapContrast: Number(event.target.value) / 100 })} />
        <button type="button" className="icon-button" aria-label="Reset map contrast" title="Reset map contrast"
          onClick={() => onChange({ mapContrast: DEFAULT_MAP_CONTRAST })}><RotateCcw size={15} /></button></div>
    </div>
  </>;
}
