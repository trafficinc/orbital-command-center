import { createRoot } from 'react-dom/client';
import { App } from './App';
import { TimezoneProvider } from './TimezoneContext';
import './styles.css';

createRoot(document.getElementById('root')!).render(<TimezoneProvider><App /></TimezoneProvider>);
