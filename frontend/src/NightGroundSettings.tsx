import { RotateCcw } from 'lucide-react';
import { DEFAULT_NIGHT_GROUND_CLARITY, nightGroundClarity } from './night-ground';

export function NightGroundSettings({ value, disabled = false, onChange }: {
  value: unknown; disabled?: boolean; onChange: (value: number) => void;
}) {
  const percent = Math.round(nightGroundClarity(value) * 100);
  return <div className="night-ground-setting">
    <div className="night-ground-heading"><label htmlFor="night-ground-clarity">Night ground clarity</label>
      <output htmlFor="night-ground-clarity" className="mono">{percent}%</output></div>
    <div className="night-ground-controls"><input id="night-ground-clarity" type="range" min={0} max={100} step={1}
      value={percent} disabled={disabled} aria-valuetext={`${percent}%`} title={disabled ? 'Day / night lighting is off' : 'Night ground clarity'}
      onChange={event => onChange(Number(event.target.value) / 100)} />
      <button type="button" className="icon-button" aria-label="Reset night ground clarity" title="Reset night ground clarity"
        disabled={disabled} onClick={() => onChange(DEFAULT_NIGHT_GROUND_CLARITY)}><RotateCcw size={15} /></button>
    </div>
  </div>;
}
