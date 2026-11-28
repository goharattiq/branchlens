import { createRoot } from 'react-dom/client';
import { initTheme } from '../lib/theme';
import '../ui/tokens.css';
import '../review/styles.css';
import './options.css';
import { Options } from './Options';

initTheme();
createRoot(document.getElementById('root')!).render(<Options />);
