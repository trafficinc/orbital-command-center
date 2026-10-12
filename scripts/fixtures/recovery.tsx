import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppErrorBoundary } from '../../frontend/src/AppErrorBoundary';

function FaultyView() {
  const [failed, setFailed] = useState(false);
  if (failed) throw new Error('<img src=x onerror="alert(1)"> Fixture render failure');
  return <><p>Fixture ready</p><button onClick={() => setFailed(true)}>Trigger render failure</button></>;
}

createRoot(document.getElementById('root')!).render(<AppErrorBoundary><FaultyView /></AppErrorBoundary>);
