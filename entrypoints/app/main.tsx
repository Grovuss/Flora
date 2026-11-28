import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/nunito/400.css';
import '@fontsource/nunito/600.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import './styles/theme.css';
import './styles/app.css';
import './styles/game.css';
import './styles/layout.css';
import './styles/avatar.css';
import './styles/communities.css';
import './styles/pages.css';
import './styles/social.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { applyPrefs } from './prefs';

applyPrefs();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
