import './renderer.css';
import '@renderer/i18n';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '@renderer/App';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { createDemoApi } from './bridge';
import { Tutorial } from './Tutorial';
import { WindowControls } from './WindowControls';

window.cosmo = createDemoApi();

// Electron normally sets nativeTheme. Scope the browser equivalent to this frame.
const system = matchMedia('(prefers-color-scheme: dark)');
function syncTheme(): void {
  const theme = useSettingsStore.getState().settings?.theme ?? 'dark';
  const dark = theme === 'system' ? system.matches : theme === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}
syncTheme();
system.addEventListener('change', syncTheme);
useSettingsStore.subscribe((state, prev) => {
  if (state.settings?.theme !== prev.settings?.theme) syncTheme();
});

// Links inside the sample video and its description are illustrative only.
function keepInDemo(event: MouseEvent): void {
  if (event.target instanceof Element && event.target.closest('a[href]')) event.preventDefault();
}
document.addEventListener('click', keepInDemo, true);
document.addEventListener('auxclick', keepInDemo, true);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <WindowControls />
    <Tutorial />
  </StrictMode>
);
