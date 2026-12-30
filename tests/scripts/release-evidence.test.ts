import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { verifyInputs, checkVersion, verifyReSignedTool } from '../../scripts/release-evidence.mjs';
import { platforms, sourceFor, expectedDigests } from '../../scripts/download-binaries.mjs';

describe('release inputs', () => {
  it('accepts changed Windows bytes only under the verified app signer', async () => {
    const read = async (): Promise<{ Status: string; Thumbprint: string }> => ({
      Status: 'Valid',
      Thumbprint: 'app'
    });
    await expect(verifyReSignedTool('tool.exe', read)).resolves.toBeUndefined();
    for (const changed of [{ Status: 'NotSigned' }, { Status: 'Valid', Thumbprint: 'other' }]) {
      await expect(
        verifyReSignedTool('tool.exe', async (path: string) =>
          path === 'tool.exe' ? changed : read()
        )
      ).rejects.toThrow(/signature/);
    }
  });
  const platform = 'win32-x64';
  const { ytDlp, deno, ffmpeg } = platforms[platform];
  const files = Object.fromEntries(
    [ytDlp, deno, ...ffmpeg].map((asset) => {
      const name = 'output' in asset ? asset.output : asset.binary;
      return [
        name,
        {
          ...sourceFor(name.replace('.exe', ''), platform),
          url: asset.url,
          archive: 'archiveName' in asset ? asset.archiveName : undefined,
          inputSha256: expectedDigests(asset.url).sha256,
          executableSha256: '0'.repeat(64)
        }
      ];
    })
  );
  const record = { platform, files, digestAlgorithm: 'SHA-256', stage: 'before platform signing' };
  it('rejects missing tools, stale source or mismatched platform before executing a tool', () => {
    expect(() => verifyInputs({ ...record, files: {} }, platform, '.')).toThrow(/Incomplete/);
    expect(() => verifyInputs(record, 'linux-x64', '.')).toThrow(/platform/);
    expect(() =>
      verifyInputs(
        {
          ...record,
          files: { ...files, 'yt-dlp.exe': { ...files['yt-dlp.exe'], version: 'invalid' } }
        },
        platform,
        '.'
      )
    ).toThrow(/version/);
    expect(() => verifyInputs(record, platform, '.')).toThrow(/digest/);
  });
  it.each([
    ['ffmpeg', 'ffmpeg version n9.1-69-g8cae55430e-Linux', '9.1-69-g8cae55430e'],
    ['ffprobe', 'ffprobe version 9.1-essentials_build', '9.1'],
    ['deno', 'deno 2.9.8 (stable, release)', '2.9.8'],
    ['yt-dlp', '2026.12.12', '2026.12.12']
  ])(
    'requires the expected %s release without accepting version prefixes',
    (name, line, version) => {
      expect(checkVersion(name, line + '\nextra', version)).toBe(line);
      expect(() => checkVersion(name, line.replace(version, version + '0'), version)).toThrow(
        /version/
      );
    }
  );
});

it('gates publication on quality and every native candidate', () => {
  const yaml = createRequire(import.meta.url)('js-yaml');
  type Job = {
    uses?: string;
    steps: {
      run?: string;
      if?: string;
      'continue-on-error'?: boolean;
      with?: Record<string, string>;
    }[];
    needs: string[];
    if?: string;
    'continue-on-error'?: boolean;
  };
  const workflow = (name: string): Record<string, Job> =>
    yaml.load(readFileSync('.github/workflows/' + name + '.yml', 'utf8'), {
      schema: yaml.JSON_SCHEMA
    }).jobs;
  const jobs = workflow('release');
  expect(jobs.quality.uses).toBe('./.github/workflows/quality.yml');
  const checks = workflow('quality').regression.steps;
  const mandatory = checks.filter((s) => !s.if && !s['continue-on-error']).map((s) => s.run);
  expect(mandatory).toEqual(
    expect.arrayContaining([
      'npm run lint -- --no-cache',
      'npm test',
      'npm run test:media',
      'npm run build',
      'npm run verify:smoke',
      'npm run verify:state',
      'node tests/renderer/queue-smoke.mjs',
      'node tests/main/startup-smoke.mjs',
      'node tests/main/native-lifecycle-smoke.mjs'
    ])
  );
  const publish = jobs['publish-release'];
  expect(publish.if).toBeUndefined();
  for (const [builder, target] of [
    ['windows', 'windows'],
    ['linux', 'linux'],
    ['macos-arm64', 'mac-arm64'],
    ['macos-x64', 'mac-x64']
  ]) {
    const key = 'build-' + builder;
    const job = jobs[key];
    expect(publish.needs).toContain(key);
    expect(job.needs).toContain('quality');
    expect(job.if).toBeUndefined();
    expect(job['continue-on-error']).toBeUndefined();
    const gate = job.steps.findIndex(
      (s) => s.run === 'node scripts/release-evidence.mjs ' + target
    );
    expect(gate).toBeGreaterThan(0);
    expect(job.steps[gate]['continue-on-error']).toBeUndefined();
    expect(job.steps[gate].if).toBeUndefined();
    expect(job.steps.at(-1)?.with?.['if-no-files-found']).toBe('error');
  }
});
