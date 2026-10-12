import { useCallback, useEffect, useRef, useState } from 'react';
import type { CatalogDisplay, CatalogPage } from './types';
import { api } from './utils';

export function useCatalog(criteria: object, revision: string | undefined, budget: number, refresh: () => void) {
  const [page, setPage] = useState<CatalogPage | null>(null);
  const [display, setDisplay] = useState<CatalogDisplay | null>(null);
  const [displayKey, setDisplayKey] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [history, setHistory] = useState<(string | null)[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const serial = useRef(0), refreshRef = useRef(refresh); refreshRef.current = refresh;
  const key = JSON.stringify(criteria);
  const active = useRef(''); active.current = `${revision}:${key}`;
  const [requestedKey, setRequestedKey] = useState(active.current);

  useEffect(() => { setCursor(null); setHistory([]); setRequestedKey(active.current); }, [key, revision]);
  useEffect(() => {
    if (!revision || requestedKey !== active.current) return;
    const controller = new AbortController(), sequence = ++serial.current, requestKey = active.current;
    setBusy(true); setError(''); setPage(null);
    const timer = setTimeout(() => {
      api<CatalogPage>('/api/catalog/search', { method: 'POST', signal: controller.signal,
        body: JSON.stringify({ ...JSON.parse(key), limit: 200, cursor, catalog_revision: revision }) })
        .then(result => {
          if (controller.signal.aborted || sequence !== serial.current || requestKey !== active.current) return;
          if (result.catalog_revision !== revision) { refreshRef.current(); return; }
          setPage(result);
        }).catch(error => {
          if (!controller.signal.aborted && sequence === serial.current) {
            setError(error.message); if (/changed|pagination/i.test(error.message)) { setCursor(null); setHistory([]); refreshRef.current(); }
          }
        }).finally(() => { if (!controller.signal.aborted && sequence === serial.current) setBusy(false); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, revision, cursor, requestedKey]);

  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController(), requestKey = active.current;
    setDisplay(null);
    const timer = setTimeout(() => {
      api<CatalogDisplay>('/api/catalog/display', { method: 'POST', signal: controller.signal,
        body: JSON.stringify({ ...JSON.parse(key), budget, catalog_revision: revision }) })
        .then(result => {
          if (controller.signal.aborted || requestKey !== active.current) return;
          if (result.catalog_revision !== revision) { refreshRef.current(); return; }
          setDisplay(result);
          setDisplayKey(requestKey);
        }).catch(error => { if (!controller.signal.aborted) { setError(error.message); if (/changed/i.test(error.message)) refreshRef.current(); } });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, revision, budget]);

  const next = useCallback(() => { if (!busy && page?.next_cursor) { setHistory(items => [...items, cursor]); setCursor(page.next_cursor); } }, [page, cursor, busy]);
  const previous = useCallback(() => { if (!busy && history.length) { setCursor(history[history.length - 1]); setHistory(items => items.slice(0, -1)); } }, [history, busy]);
  return { page: requestedKey === active.current ? page : null, display: displayKey === active.current ? display : null,
    busy, error, next, previous, hasPrevious: history.length > 0 };
}
