import { resolve } from 'path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

import { offlineIcons } from './src/renderer/offlineIcons';

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    define: { __COSMO_ICONS__: JSON.stringify(offlineIcons) },
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@': resolve('src/renderer'),
        '@renderer': resolve('src/renderer/src')
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          splash: resolve('src/renderer/splash.html')
        }
      }
    },
    plugins: [react(), tailwindcss()]
  }
});
