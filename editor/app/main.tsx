import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initialTheme } from './theme';
import './styles.css';

// the theme is on <html> before the first paint, so the page never flashes the other one
document.documentElement.dataset['theme'] = initialTheme();

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
