import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { offlineIcons } from '../../src/renderer/offlineIcons';

const demo = fileURLToPath(new URL('.', import.meta.url));
const renderer = resolve(demo, '../../src/renderer');

export default defineConfig({
  root: renderer,
  base: '/cosmo-demo/',
  publicDir: false,
  envDir: false,
  define: { __COSMO_ICONS__: JSON.stringify(offlineIcons) },
  resolve: {
    // The Next site and the embedded renderer have independent lockfiles.
    dedupe: ['react', 'react-dom', 'radix-ui', '@tabler/icons-react'],
    alias: {
      '/demo-entry.tsx': resolve(demo, 'main.tsx'),
      '@shared': resolve(renderer, '../shared'),
      '@renderer': resolve(renderer, 'src'),
      '@': renderer
    }
  },
  plugins: [
    react(),
    {
      name: 'cosmo-font',
      // Serve one copy of the variable font to the landing page, docs and demo.
      buildStart() {
        const folder = resolve(demo, '../node_modules/@fontsource-variable/google-sans-flex');
        const css = readFileSync(resolve(folder, 'opsz.css'), 'utf8');
        const asset = (fileName: string, source: string | Buffer) =>
          this.emitFile({ type: 'asset', fileName: 'font/' + fileName, source });
        asset('google-sans-flex.css', css);
        asset('LICENSE.txt', readFileSync(resolve(folder, 'LICENSE')));
        for (const [, file] of css.matchAll(/url\(\.\/(files\/[\w-]+\.woff2)\)/g)) {
          asset(file, readFileSync(resolve(folder, file)));
        }
      },
      transformIndexHtml() {
        return [
          {
            tag: 'link',
            attrs: { rel: 'stylesheet', href: '/cosmo-demo/font/google-sans-flex.css' },
            injectTo: 'head'
          }
        ];
      }
    },
    tailwindcss(),
    {
      name: 'cosmo-browser-entry',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          // Reuse the desktop shell, with local assets only and no network services.
          if (!html.includes('src="/src/main.tsx"')) throw Error('Unexpected renderer entry');
          if (!html.includes('data: blob: https: http:'))
            throw Error('Review the demo content policy');
          return html
            .replace('src="/src/main.tsx"', 'src="/demo-entry.tsx"')
            .replace(
              'data: blob: https: http:',
              "data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"
            );
        }
      }
    }
  ],
  build: {
    outDir: resolve(demo, '../public/cosmo-demo'),
    emptyOutDir: true,
    target: 'es2022'
  }
});
