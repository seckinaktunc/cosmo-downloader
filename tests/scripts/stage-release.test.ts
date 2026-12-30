import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stageRelease } from '../../scripts/stage-release.mjs';
import { releaseTargets } from '../../scripts/verify-release-assets.mjs';

const pkg = { name: 'cosmo', version: '1.2.3' };
const tag = 'v1.2.3';
const endpoint = 'repos/{owner}/{repo}/releases/42';

describe('release staging', () => {
  let directory: string;

  afterEach(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it('refuses existing releases and drafts before touching assets', () => {
    const gh = vi.fn(() => '42\n');
    expect(() => stageRelease({ tag, pkg, directory, gh })).toThrow(/already exists/);
    expect(gh).toHaveBeenCalledTimes(1);
    expect(gh).toHaveBeenCalledWith(expect.arrayContaining(['api', '--paginate']));
  });

  it.each([
    'success',
    'failed upload',
    'published',
    'wrong tag',
    'missing',
    'extra',
    'renamed',
    'incomplete',
    'size',
    'digest',
    'ambiguous'
  ])('gates publication on verified draft contents for %s', (outcome) => {
    directory = mkdtempSync(join(tmpdir(), 'cosmo-stage-'));
    const assets = Object.values(releaseTargets(pkg)).flatMap((target) => {
      const root = join(directory, target.directory);
      mkdirSync(root);
      return [...target.files, ...target.sidecars, target.manifest].map((name) => {
        writeFileSync(join(root, name), name);
        return {
          name,
          size: Buffer.byteLength(name),
          state: 'uploaded',
          digest: 'sha256:' + createHash('sha256').update(name).digest('hex')
        };
      });
    });
    const names = assets.map((asset) => asset.name);
    expect(names).toHaveLength(13);
    const last = assets.at(-1)!;
    if (outcome === 'missing') assets.pop();
    if (outcome === 'extra') assets.push({ ...last, name: 'unexpected.zip' });
    if (outcome === 'renamed') last.name = 'stale.yml';
    if (outcome === 'incomplete') last.state = 'starter';
    if (outcome === 'size') last.size++;
    if (outcome === 'digest') last.digest = 'sha256:' + '0'.repeat(64);

    let created = false;
    const gh = vi.fn((args: string[]): string => {
      if (args.includes('--paginate'))
        return created ? (outcome === 'ambiguous' ? '42\n43\n' : '42\n') : '';
      if (args[0] === 'release') {
        if (outcome === 'failed upload') throw new Error('Upload failed');
        created = true;
        return '';
      }
      if (args.includes('PATCH')) return '';
      expect(args).toEqual(['api', endpoint]);
      return JSON.stringify({
        draft: outcome !== 'published',
        tag_name: outcome === 'wrong tag' ? 'v0' : tag,
        assets: assets.reverse()
      });
    });
    const run = (): void => stageRelease({ tag, pkg, directory, gh });
    if (outcome === 'success') {
      expect(run).not.toThrow();
      expect(gh.mock.calls.at(-1)?.[0]).toEqual([
        'api',
        endpoint,
        '--method',
        'PATCH',
        '-F',
        'draft=false',
        '--silent'
      ]);
    } else {
      expect(run).toThrow();
      expect(gh.mock.calls.some(([args]) => args.includes('PATCH'))).toBe(false);
    }
    const upload = gh.mock.calls[1][0];
    expect(upload.slice(0, 5)).toEqual(['release', 'create', tag, '--draft', '--verify-tag']);
    expect(upload.slice(-names.length).map((file) => basename(file))).toEqual(names);
    expect(gh.mock.calls.flat(2)).not.toContain('--clobber');
  });
});
