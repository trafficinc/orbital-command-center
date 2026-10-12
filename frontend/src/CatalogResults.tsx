import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Star } from 'lucide-react';
import type { CatalogPage, Satellite } from './types';
import { OBJECT_TYPES, PURPOSES, virtualWindow } from './catalog-filters';

export function CatalogResults({ rows, page, table = false, selected, favorites, names, colors, onSelect, onFavorite }: {
  rows: Satellite[]; page: CatalogPage | null; table?: boolean; selected: string; favorites: string[];
  names: Record<string, string>; colors: Record<string, string>; onSelect: (id: string) => void; onFavorite: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ height: 400, top: 0 });
  const rowHeight = table ? 52 : 68;
  useEffect(() => {
    if (!host.current) return;
    const node = host.current, observer = new ResizeObserver(() => setViewport(value => ({ ...value, height: node.clientHeight })));
    observer.observe(node); return () => observer.disconnect();
  }, []);
  useEffect(() => { if (host.current) host.current.scrollTop = 0; setViewport(value => ({ ...value, top: 0 })); }, [rows]);
  const window = virtualWindow(rows.length, viewport.top, viewport.height, rowHeight);
  const favorite = (sat: Satellite) => <button className="icon-button favorite-button" aria-label={`Toggle watchlist: ${sat.name}`} title={`Toggle watchlist: ${sat.name}`}
    onClick={() => onFavorite(sat.satellite_id)}><Star size={14} fill={favorites.includes(sat.satellite_id) ? 'currentColor' : 'none'} /></button>;
  const label = (sat: Satellite) => <><span className="object-dot" style={{ background: colors[sat.group] }} /><span className="satellite-row-copy"><strong>{sat.name}</strong>
    <span>{sat.satellite_id} / {OBJECT_TYPES[sat.object_type || 'unknown']} / {names[sat.group]}</span></span></>;
  const visible = rows.slice(window.start, window.end);
  return <div ref={host} className={table ? 'table-scroll virtual-catalog' : 'satellite-list virtual-catalog'}
    onScroll={event => { const top = event.currentTarget.scrollTop; setViewport(value => ({ ...value, top })); }}>
    {table ? <table aria-rowcount={(page?.matching || 0) + 1}><thead><tr><th>Object</th><th>NORAD</th><th>Type</th><th>Purpose</th><th>Sources</th><th>Inclination</th><th>Period</th><th><Star size={13} /></th></tr></thead><tbody>
      {window.before > 0 && <tr aria-hidden="true"><td colSpan={8} style={{ height: window.before, padding: 0 }} /></tr>}
      {visible.map((sat, index) => <tr key={sat.satellite_id} aria-rowindex={(page?.offset || 0) + window.start + index + 2}
        className={selected === sat.satellite_id ? 'selected' : ''} style={{ height: rowHeight }}>
        <td><button onClick={() => onSelect(sat.satellite_id)}>{label(sat)}</button></td><td className="mono">{sat.satellite_id}</td>
        <td>{OBJECT_TYPES[sat.object_type || 'unknown']}</td><td>{(sat.purposes?.length ? sat.purposes : ['unknown']).map(value => PURPOSES[value]).join(', ')}</td>
        <td>{(sat.source_ids || [sat.group]).map(value => names[value] || value).join(', ')}</td><td>{sat.inclination_deg.toFixed(1)}</td><td>{sat.period_minutes.toFixed(1)}</td><td>{favorite(sat)}</td>
      </tr>)}
      {window.after > 0 && <tr aria-hidden="true"><td colSpan={8} style={{ height: window.after, padding: 0 }} /></tr>}
    </tbody></table> : <div role="list" aria-label="Satellite catalog"><div aria-hidden="true" style={{ height: window.before }} />
      {visible.map((sat, index) => <div key={sat.satellite_id} role="listitem" aria-setsize={page?.matching} aria-posinset={(page?.offset || 0) + window.start + index + 1}
        className={`satellite-row ${selected === sat.satellite_id ? 'selected' : ''}`} style={{ height: rowHeight }}>
        <button className="satellite-select" onClick={() => onSelect(sat.satellite_id)} aria-pressed={selected === sat.satellite_id}>{label(sat)}</button>{favorite(sat)}
      </div>)}<div aria-hidden="true" style={{ height: window.after }} />
    </div>}
  </div>;
}

export function CatalogPagination({ page, busy, previous, next, hasPrevious }: {
  page: CatalogPage | null; busy: boolean; previous: () => void; next: () => void; hasPrevious: boolean;
}) {
  return <div className="catalog-pagination"><button className="icon-button" title="Previous catalog page" aria-label="Previous catalog page" disabled={busy || !hasPrevious} onClick={previous}><ArrowLeft size={15} /></button>
    <span className="mono">{page?.matching ? `${page.offset + 1}-${page.offset + page.satellites.length} / ${page.matching}` : '0 / 0'}</span>
    <button className="icon-button" title="Next catalog page" aria-label="Next catalog page" disabled={busy || !page?.next_cursor} onClick={next}><ArrowRight size={15} /></button></div>;
}
