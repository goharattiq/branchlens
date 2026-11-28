import { createRoot } from 'react-dom/client';
import { initTheme } from '../lib/theme';
import { App } from './App';
import '../ui/tokens.css';
import './styles.css';

initTheme();
createRoot(document.getElementById('root')!).render(<App />);
