import { createRoot } from 'react-dom/client';
import { initTheme } from '../lib/theme';
import { initTooltips } from '../ui/tooltipLayer';
import { App } from './App';
import '../ui/tokens.css';
import './styles.css';

initTheme();
initTooltips();
createRoot(document.getElementById('root')!).render(<App />);
