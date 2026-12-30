import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = resolve(root, 'out-v2');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

// Launch a separate app directory so V1 and V2 never overwrite each other's builds.
mkdirSync(outputDirectory, { recursive: true });
writeFileSync(
  resolve(outputDirectory, 'package.json'),
  `${JSON.stringify({ name: `${pkg.name}-v2-dev`, version: pkg.version, main: 'main/index.js' }, null, 2)}\n`
);

const env = {
  ...process.env,
  COSMO_UI: 'v2',
  COSMO_DEV_NODE: process.execPath,
  COSMO_DEV_RESOURCES: resolve(root, 'resources'),
  ELECTRON_ENTRY: outputDirectory
};
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(
  process.execPath,
  [
    resolve(root, 'node_modules/electron-vite/bin/electron-vite.js'),
    'dev',
    '--config',
    'electron.vite.config.v2.ts',
    ...process.argv.slice(2)
  ],
  { cwd: root, env, stdio: 'inherit', windowsHide: true }
);

child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
