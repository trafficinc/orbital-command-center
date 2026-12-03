import { useEffect, useRef, useState } from 'react';
import type { Satellite } from './types';

export function SatelliteClusterPanel({ satellites, onSelect, onZoom, onClose }: {
  satellites: Satellite[]; onSelect: (id: string) => void; onZoom: () => void; onClose: () => void;
}) {
  const [page, setPage] = useState(0), host = useRef<HTMLDivElement>(null);
  useEffect(() => { host.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, []);
  const pages = Math.max(1, Math.ceil(satellites.length / 20)), current = Math.min(page, pages - 1);
  return <div ref={host} className="satellite-cluster-panel" role="dialog" aria-label="Grouped satellites"
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
    <div className="cluster-panel-heading"><strong>{satellites.length.toLocaleString()} satellites</strong>
      <button aria-label="Close satellite group" onClick={onClose}>×</button></div>
    <p>Grouped by their position on screen.</p>
    <button className="secondary-button cluster-zoom" onClick={onZoom}>Zoom to group</button>
    <ul>{satellites.slice(current * 20, current * 20 + 20).map(satellite => <li key={satellite.satellite_id}>
      <button onClick={() => onSelect(satellite.satellite_id)}><span>{satellite.name}</span><small>NORAD {satellite.satellite_id}</small></button>
    </li>)}</ul>
    {pages > 1 && <div className="cluster-pages"><button disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
      <span>{current + 1} / {pages}</span><button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Next</button></div>}
  </div>;
}
