import { afterEach, expect, it, vi } from 'vitest';
import { checkBundledComponents } from '@main/services/componentUpdates';
import versions from '../../../src/shared/binaryVersions.json';

afterEach(() => vi.unstubAllGlobals());

it('checks both shipped tools, choosing the newest numeric stable FFmpeg tag', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ tag_name: 'v' + versions.deno }))
    .mockResolvedValueOnce(
      Response.json([
        { name: 'n95.3-rc1' },
        { name: 'n10.0' },
        { name: 'n9.10.3' },
        { name: 'n10.0.1' },
        { name: 'n4.5' }
      ])
    );
  vi.stubGlobal('fetch', fetch);
  const results = await checkBundledComponents();
  expect(results).toMatchObject([
    { name: 'Deno', status: 'current', currentVersion: versions.deno },
    { name: 'FFmpeg', status: 'available', latestVersion: '10.0.1' }
  ]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/repos/denoland/deno/releases/latest',
    'https://api.github.com/repos/FFmpeg/FFmpeg/tags?per_page=100'
  ]);
});

it('keeps the other result if one request fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ tag_name: 'v99.0.1' }))
      .mockRejectedValueOnce(new Error('offline'))
  );
  expect(await checkBundledComponents()).toMatchObject([
    { name: 'Deno', status: 'available' },
    { name: 'FFmpeg', status: 'error' }
  ]);
});

it('does not claim malformed or unavailable releases are current', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ tag_name: 'v7.0.1-beta' }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
  );
  expect((await checkBundledComponents()).map((row) => row.status)).toEqual(['error', 'error']);
});
