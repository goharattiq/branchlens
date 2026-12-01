import { createRoot } from 'react-dom/client';
import { initTheme } from '../lib/theme';
import { initTooltips } from '../ui/tooltipLayer';
import '../ui/tokens.css';
import '../review/styles.css';
import './options.css';
import { Options } from './Options';

initTheme();
initTooltips();
createRoot(document.getElementById('root')!).render(<Options />);
