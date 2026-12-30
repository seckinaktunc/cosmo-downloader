/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function releaseTargets(pkg) {
  const base = pkg.name + '-' + pkg.version;
  const installer = base + '-setup.exe';
  const mac = (arch) => {
    const name = base + '-mac-' + arch;
    return {
      directory: 'macos-' + arch,
      manifest: 'latest-' + arch + '-mac.yml',
      files: [name + '.zip', name + '.dmg'],
      sidecars: [name + '.zip.blockmap']
    };
  };
  return {
    windows: {
      directory: 'windows',
      manifest: 'latest.yml',
      files: [installer],
      sidecars: [installer + '.blockmap']
    },
    linux: {
      directory: 'linux',
      manifest: 'latest-linux.yml',
      files: [base + '.AppImage'],
      sidecars: []
    },
    'mac-arm64': mac('arm64'),
    'mac-x64': mac('x64')
  };
}

export function assetSize(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || !info.size) throw new Error('Missing or empty release asset: ' + path);
  return info.size;
}

// Installers can be hundreds of megabytes. Keep memory usage bounded.
export function assetDigest(path, algorithm, encoding) {
  const hash = createHash(algorithm);
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const file = openSync(path, 'r');
  try {
    let bytes;
    while ((bytes = readSync(file, buffer)) > 0) hash.update(buffer.subarray(0, bytes));
    return hash.digest(encoding);
  } finally {
    closeSync(file);
  }
}

export function verifyReleaseAssets(
  target,
  directory = 'dist',
  pkg = JSON.parse(readFileSync('package.json', 'utf8'))
) {
  const targets = releaseTargets(pkg);
  if (!Object.hasOwn(targets, target)) throw new Error('Unknown release target.');
  const { manifest, files, sidecars } = targets[target];
  for (const name of [manifest, ...sidecars]) assetSize(join(directory, name));
  // Only platform builders install npm dependencies. The publishing job imports
  // the inventory and hashing helpers above without running package scripts.
  const yaml = createRequire(import.meta.url)('js-yaml');
  const data = yaml.load(readFileSync(join(directory, manifest), 'utf8'), {
    schema: yaml.JSON_SCHEMA
  });
  if (data?.version !== pkg.version) throw new Error('Unexpected release version in ' + manifest);
  if (!Array.isArray(data.files) || data.files.length !== files.length || 'packages' in data)
    throw new Error('Unexpected updater file list in ' + manifest);

  // Match against trusted artifact names before reading any paths. The builder
  // puts the ZIP first on macOS and repeats the primary entry for older clients.
  for (const [index, name] of files.entries()) {
    const entry = data.files[index];
    if (entry?.url !== name) throw new Error('Unexpected updater path in ' + manifest);
    const path = join(directory, name);
    if (entry.size !== assetSize(path)) throw new Error('Incorrect updater size for ' + name);
    if (entry.sha512 !== assetDigest(path, 'sha512', 'base64'))
      throw new Error('Incorrect updater SHA-512 for ' + name);
  }
  const primary = data.files[0];
  if (
    data.path !== primary.url ||
    data.sha512 !== primary.sha512 ||
    (Object.hasOwn(data, 'size') && data.size !== primary.size)
  )
    throw new Error('Inconsistent primary updater entry in ' + manifest);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]))
  verifyReleaseAssets(process.argv[2]);
