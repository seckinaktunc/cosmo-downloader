/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runSmoke } from './verify-smoke.mjs';
import { join, resolve } from 'path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'url';

// Includes mounting or extracting the AppImage before Electron starts its own timer.
const SMOKE_TEST_TIMEOUT_MS = 240_000;
/** @type {import('./verify-smoke.mjs').SmokeSpawn} */
const spawnSmoke = spawn;

export function getLinuxSmokeTestArgs(artifact) {
  return ['-a', artifact];
}

export function verifyDesktopEntry(contents) {
  const command = contents.split(/\r?\n/).find((line) => line.startsWith('Exec='));
  if (!command || !/^Exec=AppRun\s+%U\s*$/.test(command))
    throw new Error('Unexpected AppImage desktop launcher. Expected Exec=AppRun %U.');
}

// Inspect the desktop integration in the actual artifact, not just builder options.
function checkLauncher(artifact) {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-appimage-'));
  try {
    execFileSync(resolve(artifact), ['--appimage-extract', '*.desktop'], {
      cwd: directory,
      timeout: 60_000,
      stdio: 'pipe'
    });
    const root = join(directory, 'squashfs-root');
    const entries = readdirSync(root).filter((name) => name.endsWith('.desktop'));
    if (entries.length !== 1) throw new Error('Expected exactly one AppImage desktop entry.');
    verifyDesktopEntry(readFileSync(join(root, entries[0]), 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function getLinuxAppImageArtifact(distDir = 'dist') {
  return getLinuxAppImageArtifactWithFs(distDir);
}

/**
 * @param {string} [distDir]
 * @param {{readDir?: (path: string) => string[], stat?: (path: string) => {mtimeMs: number}}} [files]
 * @returns {string | undefined}
 */
export function getLinuxAppImageArtifactWithFs(
  distDir = 'dist',
  { readDir = readdirSync, stat = statSync } = {}
) {
  return readDir(distDir)
    .filter((name) => name.endsWith('.AppImage'))
    .map((name) => join(distDir, name))
    .sort((a, b) => stat(b).mtimeMs - stat(a).mtimeMs)[0];
}

export async function verifyLinuxPackage({
  distDir = 'dist',
  platform = process.platform,
  env = process.env,
  timeoutMs = SMOKE_TEST_TIMEOUT_MS,
  getArtifact = getLinuxAppImageArtifact,
  pathExists = existsSync,
  verifyLauncher = checkLauncher,
  spawnProcess = spawnSmoke
} = {}) {
  if (platform !== 'linux') {
    throw new Error('Linux package verification must run on Linux.');
  }

  const artifact = getArtifact(distDir);
  if (!artifact) {
    throw new Error(`No Linux AppImage artifact found in ${distDir}.`);
  }

  if (!pathExists(artifact)) {
    throw new Error(`Linux AppImage artifact is missing: ${artifact}`);
  }

  await verifyLauncher(artifact);
  const cleanEnv = { ...env, APPIMAGE_SILENT_INSTALL: '1' };
  delete cleanEnv.APPIMAGE_EXTRACT_AND_RUN;
  const options = {
    command: 'xvfb-run',
    args: getLinuxSmokeTestArgs(artifact),
    timeoutMs,
    spawnProcess
  };
  // A normal FUSE mount is read-only. Extraction alone cannot exercise that case.
  console.log('Testing the mounted AppImage.');
  await runSmoke({ ...options, env: cleanEnv });
  console.log('Testing the extracted AppImage.');
  await runSmoke({ ...options, env: { ...cleanEnv, APPIMAGE_EXTRACT_AND_RUN: '1' } });
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  verifyLinuxPackage()
    .then(() => {
      console.log('Linux AppImage smoke test passed.');
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
