import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Use the locked runner and force the real-engine suite on every platform.
// Missing tools must fail this command instead of silently skipping integration.
const result = spawnSync(
  process.execPath,
  [
    resolve('node_modules/vitest/vitest.mjs'),
    'run',
    'tests/main/services/mediaIntegration.test.ts',
    // Windows quality already runs the full unit suite. Exercise the native
    // detached-process group control on the Linux and macOS media hosts too.
    ...(process.platform === 'win32'
      ? []
      : ['tests/main/utils/process.test.ts', 'tests/main/utils/processTermination.test.ts'])
  ],
  {
    env: { ...process.env, COSMO_MEDIA_TESTS: '1', COSMO_DEV_RESOURCES: resolve('resources') },
    stdio: 'inherit',
    windowsHide: true
  }
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
