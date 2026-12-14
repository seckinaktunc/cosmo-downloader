import '@fontsource-variable/space-grotesk';
import './globals.css';
import '../i18n';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../components/v2/App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
