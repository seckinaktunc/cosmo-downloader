import { ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchLibrary } from '@main/services/localSearch';
import { parseSearchPage, searchArgs } from '@main/services/searchProvider';
import { SearchService } from '@main/services/searchService';
import { killProcessTree, spawnProcess } from '@main/utils/process';
import { DEFAULT_EXPORT_SETTINGS, createDefaultSettings } from '@shared/defaults';
import { DEFAULT_SEARCH_SETTINGS, type SearchRequest } from '@shared/search';
import type { DownloadHistoryEntry, QueueItem } from '@shared/types';

vi.mock('@main/utils/process', () => ({ spawnProcess: vi.fn(), killProcessTree: vi.fn() }));

const query: SearchRequest = {
  requestId: 'search-1',
  provider: 'youtube',
  query: 'Piano & guitar',
  offset: 0
};
const id = 'abc123DEF45';
const youtube = `https://www.youtube.com/watch?v=${id}`;
const music = `https://music.youtube.com/watch?v=${id}`;
const track = 'https://soundcloud.com/author/track';

function item(name: string, url: string): QueueItem {
  return {
    id: name,
    status: 'pending',
    createdAt: '',
    updatedAt: '',
    exportSettings: DEFAULT_EXPORT_SETTINGS,
    settings: createDefaultSettings('/downloads'),
    metadata: {
      title: name,
      requestId: name,
      uploader: 'The author',
      url,
      containers: [],
      videoCodecs: [],
      audioCodecs: [],
      fpsOptions: [],
      formats: []
    }
  };
}

describe('online search', () => {
  it('uses one extra flat entry for pagination and passes user text as a single argument', () => {
    const args = searchArgs({ ...query, offset: 5 });
    expect(args).toContain('--flat-playlist');
    expect(args).toContain('--skip-download');
    expect(args).not.toContain('--cookies-from-browser');
    expect(args.slice(-6)).toEqual([
      '--playlist-start',
      '6',
      '--playlist-end',
      '11',
      '--',
      'ytsearch11:Piano & guitar'
    ]);
    expect(searchArgs({ ...query, provider: 'soundcloud' }).at(-1)).toBe(
      'scsearch6:Piano & guitar'
    );
    expect(searchArgs({ ...query, provider: 'youtubeMusic' }).at(-1)).toBe(
      'https://music.youtube.com/search?q=Piano%20%26%20guitar#songs'
    );
  });

  it('normalizes YouTube videos, skips invalid rows and handles sparse song metadata', () => {
    const output = JSON.stringify({
      entries: [
        {
          id,
          title: 'Piano',
          channel: 'Author',
          duration: 123,
          thumbnails: [
            { url: 'file:///tmp/private' },
            { url: 'https://example.com/cover.jpg', width: 320 }
          ]
        },
        { id, title: 'Repeated' },
        null,
        { id: 'bad', title: 'No video' },
        {},
        { id: 'extra123456', title: 'Next' }
      ]
    });
    expect(parseSearchPage('youtube', output)).toEqual({
      items: [
        {
          id,
          title: 'Piano',
          uploader: 'Author',
          duration: 123,
          thumbnail: 'https://example.com/cover.jpg',
          url: youtube
        }
      ],
      hasMore: true
    });
    expect(
      parseSearchPage('youtubeMusic', JSON.stringify({ entries: [{ id, title: 'Song' }] }))
    ).toMatchObject({
      items: [
        { url: music, title: 'Song', thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` }
      ],
      hasMore: false
    });
    expect(parseSearchPage('youtube', '{"entries":[]}')).toEqual({ items: [], hasMore: false });
    expect(() => parseSearchPage('youtube', '{}')).toThrow();
  });

  it('selects the public SoundCloud link over the API URL', () => {
    const url = 'https://api.soundcloud.com/tracks/100';
    const output = JSON.stringify({
      entries: [
        { id: '100', title: 'Track', url, webpage_url: track },
        { id: '101', title: 'API only', url }
      ]
    });
    expect(parseSearchPage('soundcloud', output).items).toEqual([
      { id: '100', title: 'Track', url: track }
    ]);
  });
});

describe('local matching', () => {
  const queue = [item('First song', `https://youtu.be/${id}?t=5`), item('Second song', track)];
  const history: DownloadHistoryEntry[] = [
    { ...item('Old video', youtube), status: 'fetch_failed' },
    { ...item('Live song', track + '/?utm_source=app'), status: 'completed' }
  ];
  const request = { query: 'SONG author', queueLimit: 1, historyLimit: 3, urls: [music, track] };

  it('filters across sources while retaining order and non-download history', () => {
    const results = searchLibrary(request, queue, history);
    expect(results.queue).toMatchObject({
      items: [{ id: 'First song', source: 'queue' }],
      hasMore: true
    });
    expect(results.history).toMatchObject({
      items: [{ id: 'Live song', status: 'completed' }],
      hasMore: false
    });
    expect(
      searchLibrary({ ...request, query: 'youtube.com' }, queue, history).history.items[0].status
    ).toBe('fetch_failed');
  });

  it('matches short links and music aliases independently of the Include toggles', () => {
    const results = searchLibrary({ ...request, queueLimit: 0, historyLimit: 0 }, queue, history);
    expect(results.queue.items).toEqual([]);
    expect(results.history.items).toEqual([]);
    expect(results.queued).toEqual([music, track]);
    expect(results.downloaded).toEqual([track]);
  });

  it('applies visibility before the history page limit without affecting badges or queue', () => {
    const visibility = { downloaded: true, fetched: false, failed: false, cancelled: false };
    const search = { ...request, query: 'author', historyLimit: 1 };
    const results = searchLibrary(search, queue, history, visibility);
    expect(results.history).toMatchObject({ items: [{ status: 'completed' }], hasMore: false });
    const hidden = searchLibrary(search, queue, history, { ...visibility, downloaded: false });
    expect(hidden.history).toEqual({ items: [], hasMore: false });
    expect(hidden.downloaded).toEqual([track]);
    expect(hidden.queue).toEqual(results.queue);
    expect(hidden.queue.items).toHaveLength(1);
  });
});

function service(path: string, recentLimit?: () => number): SearchService {
  return new SearchService(
    { getPaths: () => ({ ytdlp: 'yt-dlp', deno: 'deno', ffmpeg: 'ffmpeg' }) },
    { getSnapshot: () => ({ items: [], paused: true }) },
    { get: () => [] },
    path,
    recentLimit
  );
}

function nextChild(): ChildProcess & {
  stdout: PassThrough;
  stderr: PassThrough;
  stdin: PassThrough;
} {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdio: ChildProcessWithoutNullStreams['stdio'] = [
    stdin,
    stdout,
    stderr,
    undefined,
    undefined
  ];
  const child = Object.assign(new ChildProcess(), { stdin, stdout, stderr, stdio });
  vi.mocked(spawnProcess).mockReturnValueOnce(child);
  return child;
}

describe('SearchService', () => {
  it('caps stored searches on save and when reopening a profile', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-search-'));
    try {
      const path = join(directory, 'search.json');
      const store = service(path, () => 2);
      const recent = ['new', 'previous', 'old'].map((query) => ({
        provider: 'youtube' as const,
        query
      }));
      await store.saveSettings({ ...DEFAULT_SEARCH_SETTINGS, recent });
      expect(store.getSettings().recent).toEqual(recent.slice(0, 2));
      await store.dispose();
      const reopened = service(path, () => 1);
      expect(reopened.getSettings().recent).toEqual(recent.slice(0, 1));
      await reopened.dispose();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });
  it('round trips settings and confirmed queries without changing the application settings', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cosmo-search-'));
    try {
      const path = join(directory, 'search.json');
      const store = service(path);
      expect(store.getSettings()).toEqual(DEFAULT_SEARCH_SETTINGS);
      expect(store.getSettings().provider).toBeNull();
      const settings = {
        ...DEFAULT_SEARCH_SETTINGS,
        includeQueue: false,
        recent: [{ provider: 'youtube' as const, query: 'Piano' }]
      };
      await store.saveSettings(settings);
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(settings);
      expect(service(path).getSettings()).toEqual(settings);
      await store.saveSettings({ ...settings, provider: 'youtube' });
      await store.dispose();
      expect(service(path).getSettings().provider).toBe('youtube');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('cancels the prior worker and ignores late responses and stale cancellation', async () => {
    const store = service('unused');
    const first = nextChild();
    const obsolete = store.search(query);
    const second = nextChild();
    const latest = store.search({ ...query, requestId: 'next' });
    expect(killProcessTree).toHaveBeenCalledWith(first);
    await expect(obsolete).resolves.toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    first.emit('close', 1);
    store.cancel(query.requestId);
    second.stdout.write('{"entries":[]}');
    second.emit('close', 0);
    await expect(latest).resolves.toEqual({ ok: true, data: { items: [], hasMore: false } });
    expect(killProcessTree).toHaveBeenCalledTimes(1);
  });

  it('times out a stalled worker after 20 seconds', async () => {
    vi.useFakeTimers();
    const child = nextChild();
    const job = service('unused').search(query);
    vi.advanceTimersByTime(20000);
    await expect(job).resolves.toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    expect(killProcessTree).toHaveBeenCalledWith(child);
  });
  it('bounds a search page in UTF-8 bytes, kills the worker once and joins its close', async () => {
    const store = service('unused');
    const child = nextChild();
    const result = store.search(query);
    const block = '音'.repeat(256 * 1024);
    child.stdout.write(block);
    child.stdout.write(block);
    expect(killProcessTree).not.toHaveBeenCalled();
    child.stdout.write(block);
    child.stdout.write('late');
    await expect(result).resolves.toMatchObject({
      ok: false,
      error: { code: 'PROCESS_FAILED', message: expect.stringContaining('size limit') }
    });
    expect(killProcessTree).toHaveBeenCalledExactlyOnceWith(child);
    const joined = vi.fn();
    const closing = store.dispose().then(joined);
    await Promise.resolve();
    expect(joined).not.toHaveBeenCalled();
    child.emit('close', 1);
    await closing;
    expect(joined).toHaveBeenCalledOnce();
  });
  it('refuses invalid providers or negative offsets before spawning a worker', async () => {
    const store = service('unused');
    await expect(
      store.search({ ...query, provider: 'invalid' as SearchRequest['provider'] })
    ).resolves.toMatchObject({ ok: false });
    await expect(store.search({ ...query, offset: -1 })).resolves.toMatchObject({ ok: false });
    expect(spawnProcess).not.toHaveBeenCalled();
  });
});
