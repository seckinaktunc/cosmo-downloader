/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMacAppArtifactWithFs } from './verify-mac-package.mjs';

/**
 * @typedef {import('node:child_process').SpawnOptions & {env: NodeJS.ProcessEnv & {COSMO_SMOKE_PROFILE: string}}} SmokeOptions
 * @typedef {(command: string, args: string[], options: SmokeOptions) => import('node:child_process').ChildProcess} SmokeSpawn
 */
/** @type {SmokeSpawn} */
const spawnSmoke = spawn;

export function smokeTarget(packaged, platform = process.platform) {
  if (!packaged) {
    if (!existsSync('out/main/index.js') || !existsSync('out/renderer/index.html'))
      throw new Error('Build the production bundle before running the smoke test.');
    return { command: createRequire(import.meta.url)('electron'), entry: resolve('.') };
  }
  let command;
  if (platform === 'win32') command = resolve('dist', 'win-unpacked', 'Cosmo Downloader.exe');
  if (platform === 'darwin') {
    const app = getMacAppArtifactWithFs();
    if (app) command = resolve(app, 'Contents', 'MacOS', 'Cosmo Downloader');
  }
  if (!command || !existsSync(command))
    throw new Error('Missing unpacked application for this platform.');
  return { command };
}

function stopTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
      windowsHide: true
    });
    killer.once('error', () => child.kill('SIGKILL'));
    killer.once('exit', (code) => {
      if (code !== 0) child.kill('SIGKILL');
    });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

// A successful process exit alone can mean a second instance handed off to an
// already-running app. Require fresh proof from this run's empty profile.
/**
 * @param {{command: string, args?: string[], entry?: string, env?: NodeJS.ProcessEnv,
 *   timeoutMs?: number, spawnProcess?: SmokeSpawn}} options
 */
export async function runSmoke({
  command,
  args = [],
  entry,
  env = process.env,
  timeoutMs = 60_000,
  spawnProcess = spawnSmoke
}) {
  const profile = await mkdtemp(join(tmpdir(), 'cosmo-smoke-'));
  try {
    const settings = {
      clipboardPrefetchEnabled: false,
      autoPasteLinks: false,
      automaticUpdates: false,
      autoUpdateEngine: false,
      desktopNotifications: false,
      lastMediaTab: 'queue',
      defaultDownloadLocation: profile,
      lastDownloadDirectory: profile
    };
    await writeFile(join(profile, 'settings.json'), JSON.stringify(settings), { flag: 'wx' });
    const environment = {
      ...env,
      COSMO_SMOKE_TEST: '1',
      COSMO_SMOKE_PROFILE: profile,
      COSMO_DEV_RESOURCES: resolve('resources'),
      APPDATA: profile,
      LOCALAPPDATA: profile,
      XDG_CONFIG_HOME: profile,
      XDG_CACHE_HOME: profile,
      DENO_DIR: profile,
      DENO_NO_UPDATE_CHECK: '1',
      TEMP: profile,
      TMP: profile,
      TMPDIR: profile
    };
    for (const key of [
      'ELECTRON_RUN_AS_NODE',
      'ELECTRON_DISABLE_SANDBOX',
      'ELECTRON_RENDERER_URL',
      'NODE_OPTIONS',
      'COSMO_PREVIEW_SPLASH'
    ])
      delete environment[key];
    await new Promise((resolveRun, reject) => {
      const child = spawnProcess(
        command,
        [...args, '--user-data-dir=' + profile, ...(entry ? [entry] : [])],
        {
          stdio: 'inherit',
          shell: false,
          windowsHide: true,
          detached: process.platform !== 'win32',
          env: environment
        }
      );
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        stopTree(child);
      }, timeoutMs);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        if (timedOut) reject(new Error('Electron smoke test timed out.'));
        else if (code === 0) resolveRun();
        else
          reject(
            new Error(
              'Electron smoke test failed with ' +
                (signal ? 'signal ' + signal : 'code ' + code) +
                '.'
            )
          );
      });
    });
    const result = await readFile(join(profile, 'verified.json'), 'utf8').catch(() => null);
    if (!result || JSON.parse(result).ok !== true)
      throw new Error('Missing renderer and bundled binary readiness proof.');
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  await runSmoke(smokeTarget(process.argv.includes('--packaged')));
  console.log('Electron passed renderer, isolation, keyboard, IPC and binary readiness checks.');
}
