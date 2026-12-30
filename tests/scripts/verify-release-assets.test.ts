import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyReleaseAssets } from '../../scripts/verify-release-assets.mjs';

const sha512 = (text: string): string => createHash('sha512').update(text).digest('base64');

describe('release candidate inventory', () => {
  it.each([
    ['windows', 'cosmo-1.2.3-setup.exe', 'cosmo-1.2.3-setup.exe.blockmap', 'latest.yml'],
    ['linux', 'cosmo-1.2.3.AppImage', 'latest-linux.yml'],
    [
      'mac-arm64',
      'cosmo-1.2.3-mac-arm64.dmg',
      'cosmo-1.2.3-mac-arm64.zip',
      'cosmo-1.2.3-mac-arm64.zip.blockmap',
      'latest-arm64-mac.yml'
    ],
    [
      'mac-x64',
      'cosmo-1.2.3-mac-x64.dmg',
      'cosmo-1.2.3-mac-x64.zip',
      'cosmo-1.2.3-mac-x64.zip.blockmap',
      'latest-x64-mac.yml'
    ]
  ])('rejects incomplete or stale %s uploads', (target, ...names) => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-assets-'));
    const validate = (): void =>
      verifyReleaseAssets(target, directory, { name: 'cosmo', version: '1.2.3' });
    try {
      const manifest = join(directory, names.pop()!);
      for (const name of names) writeFileSync(join(directory, name), name);
      expect(validate).toThrow(/Missing/);
      writeFileSync(manifest, 'version: 1.2.2\n');
      expect(validate).toThrow(/Unexpected release version/);
      writeFileSync(manifest, 'version: 1.2.3\n');
      expect(validate).toThrow(/file list/);
      const files = names
        .filter((name) => !name.endsWith('.blockmap'))
        .reverse()
        .map((url) => ({
          url,
          size: Buffer.byteLength(url),
          sha512: sha512(url)
        }));
      const metadata = { version: '1.2.3', files, path: files[0].url, sha512: files[0].sha512 };
      const write = (changes: object): void =>
        writeFileSync(manifest, JSON.stringify({ ...metadata, ...changes }));
      write({});
      expect(validate).not.toThrow();
      for (const change of [{ path: '../other.zip' }, { sha512: sha512('other') }, { size: 1 }]) {
        write(change);
        expect(validate).toThrow(/primary/);
      }
      for (const change of [
        { files: files.slice(1) },
        { files: [...files, files[0]] },
        { packages: { x64: { path: 'other' } } }
      ]) {
        write(change);
        expect(validate).toThrow(/file list/);
      }
      for (const [index, file] of files.entries()) {
        for (const [patch, expected] of [
          [{ url: '../' + file.url }, /updater path/],
          [{ url: 'https://example.invalid/' + file.url }, /updater path/],
          [{ size: file.size + 1 }, /updater size/],
          [{ size: undefined }, /updater size/],
          [{ sha512: sha512('other') }, /SHA-512/]
        ] as const) {
          write({ files: files.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
          expect(validate).toThrow(expected);
        }
        write({});
        const path = join(directory, file.url);
        writeFileSync(path, Buffer.alloc(file.size));
        expect(validate).toThrow(/SHA-512/);
        writeFileSync(path, file.url);
      }
      writeFileSync(join(directory, names[0]), '');
      expect(validate).toThrow(/empty/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it('checks a YAML manifest with multiple read chunks and rejects duplicate keys', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-yaml-'));
    try {
      const name = 'cosmo-1.2.3.AppImage';
      const bytes = 'x'.repeat(1_048_600);
      const hash = sha512(bytes);
      writeFileSync(join(directory, name), bytes);
      const manifest = join(directory, 'latest-linux.yml');
      const yaml = [
        'version: 1.2.3',
        'files:',
        '  - url: ' + name,
        '    size: ' + bytes.length,
        '    sha512: ' + hash,
        '    blockMapSize: 42',
        'path: ' + name,
        'sha512: ' + hash
      ].join('\n');
      const validate = (): void =>
        verifyReleaseAssets('linux', directory, { name: 'cosmo', version: '1.2.3' });
      writeFileSync(manifest, yaml);
      expect(validate).not.toThrow();
      writeFileSync(manifest, yaml + '\npath: other.AppImage\n');
      expect(validate).toThrow(/duplicated mapping key/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
