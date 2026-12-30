// Compatibility entry for previously registered development login items.
// The CLI resolves the project relative to cwd, regardless of the login shell.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
process.env.COSMO_DEV_NODE = process.execPath;
delete process.env.ELECTRON_RUN_AS_NODE;
process.argv.splice(2, 0, 'dev');
await import('../node_modules/electron-vite/bin/electron-vite.js');
