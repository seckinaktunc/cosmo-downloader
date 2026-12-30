/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Record only reviewed inputs and generated artifacts. Do not archive the environment.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  platforms,
  sourceFor,
  expectedDigests,
  fileDigest,
  isArchiveNotice,
  verifyDigest
} from './download-binaries.mjs';
import { getMacAppArtifactWithFs } from './verify-mac-package.mjs';
import { readAuthenticodeStatus } from './verify-windows-signing.mjs';
import { assetSize, releaseTargets, verifyReleaseAssets } from './verify-release-assets.mjs';

const targets = {
  windows: 'win32-x64',
  linux: 'linux-x64',
  'mac-arm64': 'darwin-arm64',
  'mac-x64': 'darwin-x64'
};
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

export function verifyInputs(record, platform, directory) {
  if (
    !Object.hasOwn(platforms, platform) ||
    record?.platform !== platform ||
    record.digestAlgorithm !== 'SHA-256' ||
    record.stage !== 'before platform signing' ||
    Object.keys(record.files ?? {}).length !== 4
  )
    throw Error('Incomplete binary record or incorrect platform');
  const { ytDlp, deno, ffmpeg } = platforms[platform];
  for (const asset of [ytDlp, deno, ...ffmpeg]) {
    const name = asset.output ?? asset.binary;
    const input = record.files[name];
    const source = sourceFor(name.replace(/\.exe$/, ''), platform);
    const pin = expectedDigests(asset.url);
    if (
      input?.url !== asset.url ||
      input.archive !== asset.archiveName ||
      input.inputSha256 !== pin.sha256 ||
      Object.entries(source).some(([k, v]) => input[k] !== v)
    )
      throw Error('Unexpected origin or version for ' + name);
    const expected =
      pin.executableSha256 ?? (asset.archiveName ? input.executableSha256 : pin.sha256);
    if (expected !== input.executableSha256)
      throw Error('Executable digest differs from pin for ' + name);
    verifyDigest(join(directory, name), expected);
  }
}

export function checkVersion(tool, output, expected) {
  const line = output.split(/\r?\n/)[0];
  if (tool !== 'yt-dlp' && !line.startsWith(tool + ' '))
    throw Error('Wrong packaged tool for ' + tool);
  const version =
    tool === 'yt-dlp'
      ? line.trim()
      : line.replace(/^(?:ffmpeg|ffprobe|deno) (?:version )?n?/, '').split(' ')[0];
  if (
    version !== expected &&
    !version.startsWith(expected + '-') &&
    !version.startsWith(expected + '+')
  )
    throw Error('Unexpected packaged ' + tool + ' version, expected ' + expected);
  return line;
}

function packageResources(target) {
  if (target === 'windows') return 'dist/win-unpacked/resources';
  if (target === 'linux') return 'dist/linux-unpacked/resources';
  const app = getMacAppArtifactWithFs();
  if (!app) throw Error('Expected packaged macOS app');
  return join(app, 'Contents', 'Resources');
}

export async function verifyReSignedTool(path, readSignature = readAuthenticodeStatus) {
  const [app, tool] = await Promise.all([
    readSignature(resolve('dist/win-unpacked/Cosmo Downloader.exe')),
    readSignature(path)
  ]);
  if (
    app.Status !== 'Valid' ||
    tool.Status !== 'Valid' ||
    !app.Thumbprint ||
    app.Thumbprint !== tool.Thumbprint
  )
    throw Error('Unexpected Windows tool signature');
}

export const sharedLicenses = [
  'GPL-3.0.txt',
  'deno-LICENSE.txt',
  'yt-dlp-LICENSE.txt',
  'yt-dlp-THIRD_PARTY_LICENSES.txt',
  'npm-THIRD_PARTY_LICENSES.txt',
  'flag-icons-LICENSE.txt',
  'svg-logos-LICENSE.txt'
];

// Archives contain optional provider notices in nested directories. Preserve their
// relative paths, reject unexpected files and compare bytes before running tools.
function noticeFiles(directory, prefix = '') {
  const info = lstatSync(directory, { throwIfNoEntry: false });
  if (!info) return [];
  if (!info.isDirectory()) throw Error('Expected a notice directory');
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = prefix + entry.name;
    if (entry.isDirectory()) return noticeFiles(join(directory, entry.name), path + '/');
    if (!entry.isFile()) throw Error('Unexpected notice entry ' + path);
    return [path];
  });
}

export function verifyNotices(resources, platform, project = '.') {
  const licenses = join(resources, 'licenses');
  const expected = new Map([
    ['Cosmo-Downloader-LICENSE.txt', join(project, 'LICENSE')],
    ['THIRD_PARTY_NOTICES.md', join(project, 'THIRD_PARTY_NOTICES.md')],
    ...sharedLicenses.map((name) => [name, join(project, 'resources', 'licenses', name)])
  ]);
  const prefix = 'bin/' + platform + '/licenses/';
  const source = join(project, 'resources', prefix);
  for (const name of noticeFiles(source)) {
    if (isArchiveNotice(name.split('/').at(-1))) expected.set(prefix + name, join(source, name));
  }
  /** @type {Record<string, string>} */
  const notices = {};
  for (const [root, base] of [
    [licenses, ''],
    [join(resources, prefix), prefix]
  ]) {
    for (const name of noticeFiles(root)) {
      const key = base + name;
      const original = expected.get(key);
      if (!original) throw Error('Unexpected packaged notice ' + key);
      notices[key] = fileDigest(original);
      verifyDigest(join(root, name), notices[key]);
      expected.delete(key);
    }
  }
  if (expected.size) throw Error('Missing packaged notice ' + expected.keys().next().value);
  return notices;
}

export async function recordCandidate(target) {
  const platform = process.platform + '-' + process.arch;
  if (targets[target] !== platform) throw Error('Release target does not match the build host');
  const pkg = read('package.json');
  verifyReleaseAssets(target, 'dist', pkg);
  const dir = join('resources', 'bin', platform);
  const record = read(join(dir, 'binary-provenance.json'));
  verifyInputs(record, platform, dir);
  const resources = packageResources(target);
  const root = join(resources, 'bin');
  const bin = join(root, platform);
  const allowed = new Set([...Object.keys(record.files), 'binary-provenance.json', 'licenses']);
  if (
    readdirSync(root).some((name) => name !== platform) ||
    readdirSync(bin).some((name) => !allowed.has(name))
  )
    throw Error('Unexpected platform or unreviewed file in packaged tools');
  verifyDigest(
    join(bin, 'binary-provenance.json'),
    fileDigest(join(dir, 'binary-provenance.json'))
  );
  const notices = verifyNotices(resources, platform);
  const tools = {};
  for (const [name, info] of Object.entries(record.files)) {
    const path = resolve(bin, name);
    const tool = name.replace(/\.exe$/, '');
    const digest = fileDigest(path);
    // The Mac gate verifies signatures in the stapled bundle. Windows signing
    // can also rewrite extraResources executables. Validate before running.
    if (digest !== info.executableSha256) {
      if (process.platform === 'win32') await verifyReSignedTool(path);
      else if (process.platform !== 'darwin') throw Error('Packaged bytes differ for ' + name);
    }
    const run = (args) =>
      execFileSync(path, args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 15000,
        maxBuffer: 512 * 1024
      });
    const media = tool === 'ffmpeg' || tool === 'ffprobe';
    const output = run(
      media ? ['-version'] : tool === 'yt-dlp' ? ['--ignore-config', '--version'] : ['--version']
    );
    const version = checkVersion(tool, output, info.version);
    const build = media ? output.match(/^configuration: (.*)$/m)?.[1] : undefined;
    if (media && !build) throw Error('Missing configuration for ' + name);
    const license = media ? run(['-hide_banner', '-L']).trim() : undefined;
    if (media && !license) throw Error('Missing license for ' + name);
    tools[name] = {
      ...info,
      packagedSha256: digest,
      reportedVersion: version,
      buildFlags: build,
      reportedLicense: license
    };
  }
  const revision =
    process.env.GITHUB_SHA ??
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Invalid source revision');
  const { manifest, files, sidecars } = releaseTargets(pkg)[target];
  const assets = [manifest, ...files, ...sidecars].map((name) => ({
    name,
    bytes: assetSize(join('dist', name)),
    sha256: fileDigest(join('dist', name))
  }));
  const lock = read('package-lock.json');
  const result = {
    revision,
    platform,
    version: pkg.version,
    node: process.version,
    electron: lock.packages['node_modules/electron'].version,
    builder: lock.packages['node_modules/electron-builder'].version,
    lockSha256: fileDigest('package-lock.json'),
    appAsarSha256: fileDigest(join(resources, 'app.asar')),
    assets,
    notices,
    tools
  };
  writeFileSync('dist/release-evidence.json', JSON.stringify(result, null, 2) + '\n');
  return result;
}
if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  await recordCandidate(process.argv[2]);
  console.log('Verified release inputs, packaged tools, notices and artifact inventory.');
}
