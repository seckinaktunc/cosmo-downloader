import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { sharedLicenses, verifyNotices } from '../../scripts/release-evidence.mjs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { getFileMatchers } from 'app-builder-lib/out/fileMatcher';
import { expect, it } from 'vitest';
import { platforms } from '../../scripts/download-binaries.mjs';

const yaml = createRequire(import.meta.url)('js-yaml');
const config = yaml.load(readFileSync('electron-builder.yml', 'utf8'));
const root = resolve('resources', 'bin');
const destination = resolve('dist', 'fixture', 'resources');

it.each(Object.entries(platforms))(
  'packages only the tools for %s from a mixed workspace',
  (platform, manifest) => {
    const [os, arch] = platform.split('-');
    const target = os === 'darwin' ? 'mac' : os === 'win32' ? 'win' : 'linux';
    const matchers =
      getFileMatchers(config, 'extraResources', destination, {
        macroExpander: (value) => value.replaceAll('${arch}', arch),
        defaultSrc: process.cwd(),
        globalOutDir: resolve('dist'),
        customBuildOptions: config[target]
      }) ?? [];
    const copies = matchers.filter(
      ({ to }) => to === join(destination, 'bin') || to.startsWith(join(destination, 'bin') + sep)
    );
    expect(copies).toHaveLength(1);
    const [copy] = copies;
    expect(copy.from).toBe(join(root, platform));
    expect(copy.to).toBe(join(destination, 'bin', platform));
    const accepts = copy.createFilter();
    const file = statSync('package.json');
    for (const asset of [manifest.ytDlp, manifest.deno, ...manifest.ffmpeg]) {
      const name = 'output' in asset ? asset.output : asset.binary;
      expect(accepts(join(copy.from, name), file)).toBe(true);
    }
    for (const name of [
      'binary-provenance.json',
      'licenses/ffmpeg/build/LICENSE.txt',
      'licenses/ffmpeg/copying.GPLv3',
      'licenses/deno/Notice',
      'licenses/ffmpeg/LICENSE'
    ])
      expect(accepts(join(copy.from, name), file)).toBe(true);
    for (const name of [
      '.downloads.json',
      'stale-tool',
      'licenses/ffmpeg/build/stale-tool',
      'licenses/ffmpeg/unrelated.exe',
      'unexpected.exe',
      'media.zip',
      'ffprobe.download'
    ])
      expect(accepts(join(copy.from, name), file)).toBe(false);
    const shared = matchers.find((m) => m.from === resolve('resources', 'licenses'))!;
    expect(shared.to).toBe(join(destination, 'licenses'));
    const sharedFilter = shared.createFilter();
    for (const notice of sharedLicenses)
      expect(sharedFilter(join(shared.from, notice), file)).toBe(true);
    expect(sharedFilter(join(shared.from, 'stale-tool'), file)).toBe(false);
  }
);

it('checks application, shared and optional provider notices against the build inputs', () => {
  const project = mkdtempSync(join(tmpdir(), 'cosmo-notices-'));
  try {
    const app = join(project, 'package');
    const shared = join(project, 'resources', 'licenses');
    mkdirSync(shared, { recursive: true });
    for (const name of sharedLicenses) writeFileSync(join(shared, name), name);
    const output = join(app, 'licenses');
    cpSync(shared, output, { recursive: true });
    for (const [name, packaged] of [
      ['LICENSE', 'Cosmo-Downloader-LICENSE.txt'],
      ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md']
    ]) {
      writeFileSync(join(project, name), name);
      writeFileSync(join(output, packaged), name);
    }
    const verify = (): Record<string, string> => verifyNotices(app, 'sample', project);
    expect(verify()).toHaveProperty(['Cosmo-Downloader-LICENSE.txt']);
    const nested = join('bin', 'sample', 'licenses', 'ffmpeg', 'vendor');
    const input = join(project, 'resources', nested);
    const packed = join(app, nested);
    mkdirSync(input, { recursive: true });
    writeFileSync(join(input, 'LICENSE'), 'provider terms');
    expect(verify).toThrow(/Missing packaged notice/);
    cpSync(input, packed, { recursive: true });
    expect(verify()).toHaveProperty(['bin/sample/licenses/ffmpeg/vendor/LICENSE']);
    writeFileSync(join(packed, 'LICENSE'), 'altered');
    expect(verify).toThrow(/SHA-256 mismatch/);
    writeFileSync(join(packed, 'LICENSE'), 'provider terms');
    writeFileSync(join(packed, 'extra'), 'other');
    expect(verify).toThrow(/Unexpected packaged notice/);
    writeFileSync(join(output, 'Cosmo-Downloader-LICENSE.txt'), 'different');
    expect(verify).toThrow(/SHA-256 mismatch/);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
