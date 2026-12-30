import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import baseConfig from './electron.vite.config';

export default defineConfig({
  ...baseConfig,
  main: {
    ...baseConfig.main,
    build: { ...baseConfig.main?.build, outDir: 'out-v2/main' }
  },
  preload: {
    ...baseConfig.preload,
    build: { ...baseConfig.preload?.build, outDir: 'out-v2/preload' }
  },
  renderer: {
    ...baseConfig.renderer,
    resolve: {
      ...baseConfig.renderer?.resolve,
      alias: {
        ...baseConfig.renderer?.resolve?.alias,
        '@shared': resolve('src/shared'),
        '@': resolve('src/renderer')
      }
    },
    build: {
      ...baseConfig.renderer?.build,
      outDir: 'out-v2/renderer',
      rollupOptions: {
        input: {
          v2: resolve('src/renderer/v2.html'),
          splash: resolve('src/renderer/splash.html')
        }
      }
    }
  }
});
