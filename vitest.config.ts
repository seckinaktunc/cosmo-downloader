import { resolve } from 'path';
import { defineConfig } from 'vitest/config';

import { offlineIcons } from './src/renderer/offlineIcons';

export default defineConfig({
  define: { __COSMO_ICONS__: JSON.stringify(offlineIcons) },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer'),
      '@main': resolve(__dirname, 'src/main'),
      '@renderer': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  test: {
    include: ['tests/**/*.{test,spec}.{ts,tsx}']
  }
});
