import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import {
  deferredSourceReview,
  reviewTemplate,
  verifyRecords,
  verifyArchives
} from '../../scripts/verify-source-review.mjs';
const digest = (data: string): string => createHash('sha256').update(data).digest('hex');
type RecordSet = Record<
  string,
  {
    tools: Record<string, Record<string, string>>;
    sourceArchive: string;
    sourceSha256: string;
    reviewReference: string;
    redistributionApproved: boolean;
  }
>;

function reviewed(): RecordSet {
  const rows = JSON.parse(JSON.stringify(reviewTemplate())) as RecordSet;
  for (const row of Object.values(rows)) {
    row.sourceArchive = 'https://example.invalid/fixture.zip';
    row.sourceSha256 = digest('material');
    row.reviewReference = 'Test-only approval fixture';
    row.redistributionApproved = true;
    for (const item of Object.values(row.tools)) {
      item.executableSha256 ??= digest('executable');
      if ('buildFlagsSha256' in item) item.buildFlagsSha256 = digest('config');
    }
  }
  return rows;
}

it('reports all missing targets and rejects stale input, unapproved and incomplete records', () => {
  expect(() => verifyRecords({})).toThrow(
    /win32-x64[\s\S]*linux-x64[\s\S]*darwin-x64[\s\S]*darwin-arm64/
  );
  const rows = reviewed();
  expect(() => verifyRecords(rows)).not.toThrow();
  rows['darwin-arm64'].redistributionApproved = false;
  expect(() => verifyRecords(rows)).toThrow(/darwin-arm64/);
  rows['linux-x64'].tools.ffmpeg.url += 'changed';
  expect(() => verifyRecords(rows)).toThrow(/linux-x64.*ffmpeg/);
  delete rows['win32-x64'].tools['deno.exe'];
  expect(() => verifyRecords(rows)).toThrow(/win32-x64.*deno/);
});

it('compares exact pre-signing binaries and compiler options to the packaged evidence', () => {
  const rows = reviewed();
  const platform = 'win32-x64';
  const tools = Object.fromEntries(
    Object.entries(rows[platform].tools).map(([n, tool]) => [
      n,
      { ...tool, packagedSha256: digest('signed'), buildFlags: 'config' }
    ])
  );
  expect(() => verifyRecords(rows, { platform, tools })).not.toThrow();
  tools['ffmpeg.exe'].buildFlags = 'new';
  expect(() => verifyRecords(rows, { platform, tools })).toThrow('ffmpeg.exe matching candidate');
  rows[platform].tools['deno.exe'].executableSha256 = digest('changed');
  expect(() => verifyRecords(rows, { platform, tools })).toThrow('deno.exe matching candidate');
});

it('verifies public bytes once per source URL and rejects missing, empty or mismatched content', async () => {
  const rows = reviewed();
  const load = vi.fn(async () => new Response('material'));
  await verifyArchives(rows, load);
  expect(load).toHaveBeenCalledTimes(1);
  for (const reply of [
    new Response('', { status: 404 }),
    new Response(''),
    new Response('modified')
  ]) {
    await expect(verifyArchives(rows, async () => reply)).rejects.toThrow();
  }
  rows['linux-x64'].sourceArchive = 'http://example.invalid/file.zip';
  await expect(verifyArchives(rows, load)).rejects.toThrow('linux-x64');
  expect(load).toHaveBeenCalledTimes(1);
});

it('requires review before local mutation, after all package checks and before the draft', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  for (const script of ['build:win', 'build:unpack', 'build:linux', 'build:mac'])
    expect(pkg.scripts[script]).toContain('--publish never');
  expect(pkg.scripts['release:public']).toBe('node scripts/release-public.mjs');
  const local = readFileSync('scripts/release-public.mjs', 'utf8');
  expect(local).toMatch(/checkSourceArchives\(\)\s*\.then\(\(\)\s*=>\s*runReleasePublic\(\)\)/);
  const workflow = readFileSync('.github/workflows/release.yml', 'utf8');
  expect(
    workflow.match(
      /- run: node scripts\/release-evidence.mjs [^\n]+\n\s*- run: node scripts\/verify-source-review.mjs --candidate/g
    )
  ).toHaveLength(4);
  const stage = readFileSync('scripts/stage-release.mjs', 'utf8');
  expect(stage).toMatch(/await checkPublication\(\);\s+stageRelease\(/);
});

it('defers incomplete source review for the v2.0.0 tag only and still checks the actual tools', () => {
  const rows = JSON.parse(readFileSync('docs/source-review.json', 'utf8'));
  const platform = 'linux-x64';
  const partial = reviewed();
  partial[platform].sourceArchive = '';
  partial[platform].redistributionApproved = false;
  const records = JSON.parse(JSON.stringify(partial));
  records[platform].tools.ffmpeg.buildFlagsSha256 = null;
  const tools: Record<string, Record<string, string>> = Object.fromEntries(
    Object.entries(partial[platform].tools).map(([name, info]) => [
      name,
      { ...info, packagedSha256: digest('package'), buildFlags: 'config' }
    ])
  );
  const candidate = { version: '2.0.0', platform, tools };
  const deferred = deferredSourceReview('refs/tags/v2.0.0', '2.0.0');
  expect(deferred).toBe(true);
  expect(() => verifyRecords(rows, undefined, deferred)).not.toThrow();
  expect(() => verifyRecords(records, candidate, deferred)).not.toThrow();
  expect(() => verifyRecords(records, candidate)).toThrow(/public source archive/);
  for (const [ref, version] of [
    ['refs/heads/v2.0.0', '2.0.0'],
    ['refs/tags/v2.0.1', '2.0.1'],
    ['refs/tags/v2.0.0', '2.0.1']
  ])
    expect(deferredSourceReview(ref, version)).toBe(false);
  expect(() => verifyRecords(records, { ...candidate, version: '2.0.1' }, deferred)).toThrow(
    /version/
  );
  tools.ffmpeg.buildFlags = '';
  expect(() => verifyRecords(records, candidate, deferred)).toThrow(/ffmpeg matching candidate/);
  tools.ffmpeg.buildFlags = 'config';
  tools.ffprobe.buildFlags = 'changed';
  expect(() => verifyRecords(records, candidate, deferred)).toThrow(/ffprobe matching candidate/);
  tools.ffprobe.buildFlags = 'config';
  tools.ffmpeg.executableSha256 = digest('unrelated');
  expect(() => verifyRecords(records, candidate, deferred)).toThrow(/ffmpeg matching candidate/);
  records[platform].tools.ffmpeg.executableSha256 = null;
  expect(() => verifyRecords(records, candidate, deferred)).toThrow(/ffmpeg input/);
});
