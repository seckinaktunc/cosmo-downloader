import { ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runSmoke, smokeTarget } from '../../scripts/verify-smoke.mjs';

describe('isolated Electron verification', () => {
  it('requires an actual package', () => {
    expect(() => smokeTarget(true, 'aix')).toThrow(/Missing unpacked/);
  });
  it.each(['pass', 'no-marker', 'failed'])(
    'cleans disposable settings after %s',
    async (outcome) => {
      let directory = '';
      const result = runSmoke({
        command: 'electron',
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          ELECTRON_RENDERER_URL: 'untrusted',
          COSMO_PREVIEW_SPLASH: 'normal'
        },
        spawnProcess: (
          _command: string,
          args: string[],
          options: import('../../scripts/verify-smoke.mjs').SmokeOptions
        ) => {
          const child = new ChildProcess();
          const env = options.env;
          directory = env.COSMO_SMOKE_PROFILE;
          expect(args).toContain('--user-data-dir=' + directory);
          expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
          expect(env.ELECTRON_RENDERER_URL).toBeUndefined();
          expect(env.COSMO_PREVIEW_SPLASH).toBeUndefined();
          expect(JSON.parse(readFileSync(join(directory, 'settings.json'), 'utf8'))).toMatchObject({
            automaticUpdates: false,
            clipboardPrefetchEnabled: false,
            autoPasteLinks: false,
            defaultDownloadLocation: directory
          });
          if (outcome !== 'no-marker')
            writeFileSync(join(directory, 'verified.json'), '{"ok":true}');
          queueMicrotask(() => child.emit('close', outcome === 'failed' ? 1 : 0));
          return child;
        }
      });
      if (outcome === 'pass') await expect(result).resolves.toBeUndefined();
      else
        await expect(result).rejects.toThrow(outcome === 'failed' ? /code 1/ : /readiness proof/);
      expect(existsSync(directory)).toBe(false);
    }
  );
});
