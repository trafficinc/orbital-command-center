import { Component, useEffect, useRef, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, X } from 'lucide-react';

export const DISPLAY_STORAGE_KEYS = [
  'orbital-preferences', 'orbital-display-budget', 'orbital-catalog-filters', 'orbital-timezone',
] as const;

export function resetDisplaySettings(storage: Pick<Storage, 'removeItem'>) {
  for (const key of DISPLAY_STORAGE_KEYS) storage.removeItem(key);
}

export function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return (message || 'An unexpected error occurred.').slice(0, 2000);
}

export function AppRecovery({ message }: { message: string }) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetError, setResetError] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);

  function reset() {
    try { resetDisplaySettings(window.localStorage); window.location.reload(); }
    catch { setResetError('Display settings could not be fully reset. Reload the app or check browser storage permissions.'); }
  }

  return <main className="app-recovery" aria-labelledby="recovery-title">
    <div className="recovery-content">
      <div className="recovery-brand">Orbital Command Center</div>
      <div role="alert"><AlertTriangle className="recovery-warning" size={28} aria-hidden="true" />
        <h1 id="recovery-title" tabIndex={-1} ref={title}>The app encountered an error</h1>
        <p>The display was interrupted. Your watchlist and saved location have not been reset.</p>
      </div>
      <div className="recovery-actions">
        <button className="primary-button" onClick={() => window.location.reload()}><RefreshCw size={16} />Reload app</button>
        {!confirmReset && <button className="secondary-button" onClick={() => setConfirmReset(true)}><RotateCcw size={16} />Reset display settings</button>}
      </div>
      {confirmReset && <section className="recovery-confirm" aria-labelledby="reset-title">
        <h2 id="reset-title">Reset display preferences?</h2>
        <p>Rendering options, object budget, catalog filters, and timezone will return to defaults. Your watchlist and saved location will remain.</p>
        <div className="recovery-actions"><button className="secondary-button" onClick={() => { setConfirmReset(false); setResetError(''); }}><X size={16} />Cancel</button>
          <button className="primary-button" onClick={reset}><RotateCcw size={16} />Reset and reload</button></div>
        {resetError && <p role="alert" className="recovery-reset-error">{resetError}</p>}
      </section>}
      <details className="recovery-details"><summary>Error details</summary><pre>{message}</pre></details>
    </div>
  </main>;
}

type State = { failed: boolean; message: string };
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false, message: '' };

  static getDerivedStateFromError(error: unknown): State {
    return { failed: true, message: errorMessage(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Orbital Command Center failed to render.', error, info.componentStack);
  }

  render() {
    return this.state.failed ? <AppRecovery message={this.state.message} /> : this.props.children;
  }
}
