import { mkdtempSync, rmSync } from 'fs';
import { createServer, get } from 'node:http';
import { once } from 'node:events';
import { join } from 'path';
import { tmpdir } from 'os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clipboard } from 'electron';
import type { AppSettings, FetchMetadataResponse, IpcResult, VideoMetadata } from '@shared/types';
import { VideoMetadataCoordinator } from '@main/services/videoMetadataCoordinator';
import type { VideoMetadataService } from '@main/services/videoMetadataService';

const send = vi.hoisted(() => vi.fn());
let clipboardText = '';

vi.mock('electron', () => ({
  app: {
    getPath: () => ''
  },
  clipboard: {
    readText: () => clipboardText
  },
  webContents: {
    getAllWebContents: () => [
      {
        isDestroyed: () => false,
        send
      }
    ]
  }
}));

const settings: AppSettings = {
  hardwareAcceleration: true,
  automaticUpdates: true,
  createFolderPerDownload: false,
  defaultDownloadLocation: '/downloads',
  lastDownloadDirectory: '/downloads',
  interfaceLanguage: 'en_US',
  cookiesBrowser: 'none',
  alwaysOnTop: false,
  compactMode: false,
  clipboardPrefetchEnabled: true,
  cacheLimitMb: 50,
  historyLimitItems: 500,
  preferencesSectionsExpanded: {
    general: true,
    metadata: true
  }
};

function metadata(requestId: string, url = 'https://example.com/video'): VideoMetadata {
  return {
    requestId,
    url,
    title: 'Video',
    containers: [],
    videoCodecs: [],
    audioCodecs: [],
    fpsOptions: [],
    formats: []
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

const tempDirs: string[] = [];

function createTempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-prefetch-'));
  tempDirs.push(directory);
  return directory;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  send.mockReset();
  clipboardText = '';
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('VideoMetadataCoordinator', () => {
  it.each([false, true])(
    'ignores delayed reads and links copied during a rapid auto-paste opt-out (prefetch=%s)',
    async (clipboardPrefetchEnabled) => {
      const current = { ...settings, clipboardPrefetchEnabled, autoPasteLinks: true };
      const paste = vi.fn();
      const fetch = vi.fn(async (id: string, url: string) => ({
        ok: true,
        data: metadata(id, url)
      }));
      const coordinator = new VideoMetadataCoordinator(
        { fetch, cancel: vi.fn() } as unknown as VideoMetadataService,
        () => current,
        createTempDirectory(),
        500,
        600,
        undefined,
        paste
      );
      coordinator.startClipboardWatcher();
      await vi.advanceTimersByTimeAsync(0);
      const delayed = deferred<string>();
      const read = vi.spyOn(clipboard, 'readText').mockImplementationOnce(() => delayed.promise);
      try {
        await vi.advanceTimersByTimeAsync(500);
        expect(read).toHaveBeenCalledOnce();
        current.autoPasteLinks = false;
        coordinator.invalidateAutoPaste();
        clipboardText = 'https://example.test/disabled';
        current.autoPasteLinks = true;
        coordinator.invalidateAutoPaste();
        delayed.resolve('https://example.test/delayed');
        await vi.advanceTimersByTimeAsync(1800);
        expect(paste).not.toHaveBeenCalled();
        expect(fetch).toHaveBeenCalledTimes(clipboardPrefetchEnabled ? 1 : 0);
        if (clipboardPrefetchEnabled) expect(fetch.mock.calls[0][1]).toBe(clipboardText);
        coordinator.invalidateClipboardPrefetch();
        clipboardText = 'https://example.test/fresh';
        await vi.advanceTimersByTimeAsync(1100);
        expect(paste).toHaveBeenCalledExactlyOnceWith(clipboardText);
      } finally {
        read.mockRestore();
        await coordinator.dispose();
      }
    }
  );

  it.each(['primary', 'attached'])(
    'settles only the cancelled %s subscriber',
    async (cancelled) => {
      const deferredResult = deferred<IpcResult<VideoMetadata>>();
      const fetch = vi.fn().mockReturnValue(deferredResult.promise);
      const cancel = vi.fn();
      const coordinator = new VideoMetadataCoordinator(
        { fetch, cancel } as unknown as VideoMetadataService,
        () => settings,
        createTempDirectory()
      );
      const request = (requestId: string): Promise<FetchMetadataResponse> =>
        coordinator.fetch({ requestId, url: 'https://example.test/video', settings });
      const primary = request('primary');
      const attached = request('attached');
      coordinator.cancel(cancelled);
      coordinator.cancel(cancelled);
      expect(cancel).not.toHaveBeenCalled();
      expect(await (cancelled === 'primary' ? primary : attached)).toMatchObject({
        result: { ok: false, error: { code: 'CANCELLED' } }
      });
      deferredResult.resolve({ ok: true, data: metadata('primary') });
      const survivor = cancelled === 'primary' ? 'attached' : 'primary';
      expect(await (cancelled === 'primary' ? attached : primary)).toMatchObject({
        result: { ok: true, data: { requestId: survivor } }
      });
      expect(fetch).toHaveBeenCalledOnce();
      const states = (id: string): string[] =>
        send.mock.calls
          .filter(([, event]) => event.requestId === id)
          .map(([, event]) => event.state);
      expect(states(cancelled)).toEqual(['started', 'cancelled']);
      expect(states(survivor)).toEqual(['started', 'succeeded']);
      await coordinator.dispose();
    }
  );

  it('starts a retry before the cancelled child closes and ignores its late success', async () => {
    const old = deferred<IpcResult<VideoMetadata>>();
    const next = deferred<IpcResult<VideoMetadata>>();
    const fetch = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const cancel = vi.fn();
    const coordinator = new VideoMetadataCoordinator(
      { fetch, cancel } as unknown as VideoMetadataService,
      () => settings,
      createTempDirectory()
    );
    const request = (requestId: string): Promise<FetchMetadataResponse> =>
      coordinator.fetch({ requestId, url: 'https://example.test/video', settings });
    const first = request('old');
    coordinator.cancel('old');
    const retry = request('retry');
    expect(cancel).toHaveBeenCalledExactlyOnceWith('old');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await first).toMatchObject({ result: { ok: false, error: { code: 'CANCELLED' } } });
    old.resolve({ ok: true, data: metadata('old') });
    await vi.advanceTimersByTimeAsync(0);
    const attached = request('attached');
    next.resolve({ ok: true, data: { ...metadata('retry'), title: 'New' } });
    for (const response of await Promise.all([retry, attached, request('again')])) {
      expect(response.result).toMatchObject({ ok: true, data: { title: 'New' } });
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    await coordinator.dispose();
  });

  it('only sends new explicit links to a loopback provider across opt-out and restart', async () => {
    const requests: string[] = [];
    const server = createServer((req, res) => {
      requests.push(req.url!);
      res.end('ok');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Expected a loopback port');
    const current = { ...settings, clipboardPrefetchEnabled: false, autoPasteLinks: false };
    const jobs: Promise<unknown>[] = [];
    const fetch = vi.fn((id: string, url: string) => {
      const job = new Promise<IpcResult<VideoMetadata>>((resolve, reject) => {
        get(
          { hostname: '127.0.0.1', port: address.port, path: new URL(url).pathname, agent: false },
          (res) => {
            res.resume();
            res.once('end', () => resolve({ ok: true, data: metadata(id, url) }));
          }
        ).once('error', reject);
      });
      jobs.push(job);
      return job;
    });
    const start = (): VideoMetadataCoordinator => {
      const coordinator = new VideoMetadataCoordinator(
        { fetch, cancel: vi.fn() } as unknown as VideoMetadataService,
        () => current,
        createTempDirectory()
      );
      coordinator.startClipboardWatcher();
      return coordinator;
    };
    const copy = async (text: string, ms = 1500): Promise<void> => {
      clipboardText = text;
      await vi.advanceTimersByTimeAsync(ms);
      await Promise.all(jobs);
    };
    let coordinator = start();
    try {
      await copy('https://example.test/off');
      current.clipboardPrefetchEnabled = true;
      await vi.advanceTimersByTimeAsync(500);
      for (const text of [
        'simple prose',
        'report.pdf',
        'example.test/bare',
        'ftp://example.test/file'
      ])
        await copy(text);
      await copy('https://example.test/pending', 500);
      current.clipboardPrefetchEnabled = false;
      coordinator.invalidateClipboardPrefetch();
      current.clipboardPrefetchEnabled = true;
      await vi.advanceTimersByTimeAsync(1500);
      expect(requests).toEqual([]);
      await copy('https://example.test/first');
      await copy('https://example.test/first');
      await copy('http://example.test/second');
      await copy('https://example.test/first');
      await coordinator.dispose();
      coordinator = start();
      await vi.advanceTimersByTimeAsync(2000);
      expect(requests).toEqual(['/first', '/second']);
      await copy('https://example.test/new');
      expect(requests).toEqual(['/first', '/second', '/new']);
    } finally {
      await coordinator.dispose();
      server.close();
    }
  });

  it.each([false, true])(
    'cancels only background work on opt-out (adopted=%s)',
    async (adopted) => {
      const hidden = deferred<IpcResult<VideoMetadata>>();
      const fetch = vi.fn().mockReturnValue(hidden.promise);
      const cancel = vi.fn();
      const coordinator = new VideoMetadataCoordinator(
        { fetch, cancel } as unknown as VideoMetadataService,
        () => settings,
        createTempDirectory()
      );
      coordinator.startClipboardWatcher();
      clipboardText = 'https://example.test/item';
      await vi.advanceTimersByTimeAsync(1100);
      expect(fetch).toHaveBeenCalledOnce();
      const visible = adopted
        ? coordinator.fetch({ requestId: 'user', url: clipboardText, settings })
        : undefined;
      coordinator.invalidateClipboardPrefetch();
      if (adopted) expect(cancel).not.toHaveBeenCalled();
      else expect(cancel).toHaveBeenCalledExactlyOnceWith(fetch.mock.calls[0][0]);
      hidden.resolve({ ok: true, data: metadata('done') });
      await visible;
      await vi.advanceTimersByTimeAsync(0);
      expect(coordinator.hasClearableCacheEntries()).toBe(adopted);
      await coordinator.dispose();
    }
  );

  it('does not send copied filenames or bare domains to a provider even when opted in', async () => {
    const fetch = vi.fn(),
      onLink = vi.fn();
    const coordinator = new VideoMetadataCoordinator(
      { fetch } as unknown as VideoMetadataService,
      () => ({ ...settings, autoPasteLinks: true }),
      createTempDirectory(),
      500,
      600,
      undefined,
      onLink
    );
    coordinator.startClipboardWatcher();
    for (const text of [
      'report.example',
      'read report.pdf today',
      'person@example.com',
      'example.com/watch?v=1'
    ]) {
      clipboardText = text;
      await vi.advanceTimersByTimeAsync(1500);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(onLink).not.toHaveBeenCalled();
    await coordinator.dispose();
  });

  it('does not use another browser for a copied link awaiting prefetch', async () => {
    const fetch = vi.fn();
    const preferences = { ...settings };
    const coordinator = new VideoMetadataCoordinator(
      { fetch } as unknown as VideoMetadataService,
      () => preferences,
      createTempDirectory()
    );
    coordinator.startClipboardWatcher();
    clipboardText = 'https://example.test/original';
    await vi.advanceTimersByTimeAsync(500);
    preferences.cookiesBrowser = 'chrome';
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).not.toHaveBeenCalled();
    await coordinator.dispose();
  });
  it('sends new copied links independently of prefetch without replaying stale clipboard contents', async () => {
    const preferences = { ...settings, clipboardPrefetchEnabled: false, autoPasteLinks: false };
    const onLink = vi.fn();
    const fetch = vi.fn();
    const coordinator = new VideoMetadataCoordinator(
      { fetch } as unknown as VideoMetadataService,
      () => preferences,
      createTempDirectory(),
      500,
      600,
      undefined,
      onLink
    );
    coordinator.startClipboardWatcher();
    clipboardText = 'https://example.com/old';
    await vi.advanceTimersByTimeAsync(500);
    preferences.autoPasteLinks = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(onLink).not.toHaveBeenCalled();
    clipboardText = 'https://example.com/new';
    await vi.advanceTimersByTimeAsync(1500);
    expect(onLink).toHaveBeenCalledExactlyOnceWith(clipboardText);
    expect(fetch).not.toHaveBeenCalled();
    coordinator.dispose();
  });

  it('waits for a playlist request, caches it and rejects it as a nested queue item', async () => {
    const url = 'https://youtube.com/playlist?list=example';
    const fetch = vi.fn(async (id: string): Promise<IpcResult<VideoMetadata>> => ({
      ok: true,
      data: {
        ...metadata(id, url),
        playlist: { entries: [{ id: '1', title: 'One', url: 'https://example.com/one' }] }
      }
    }));
    const current = { ...settings, cookiesBrowser: 'firefox' as const };
    const coordinator = new VideoMetadataCoordinator(
      { fetch } as unknown as VideoMetadataService,
      () => current,
      createTempDirectory()
    );
    coordinator.startClipboardWatcher();
    clipboardText = url;
    await vi.advanceTimersByTimeAsync(1100);
    expect(fetch).not.toHaveBeenCalled();
    const result = await coordinator.fetch({ requestId: 'preview', url, settings: current });
    expect(coordinator.playlistBrowser('preview')).toBe('firefox');
    expect(result.result).toMatchObject({
      ok: true,
      data: { playlist: { entries: [{ title: 'One' }] } }
    });
    const nested = await coordinator.fetch({
      requestId: 'child',
      url,
      settings: current,
      allowPlaylist: false
    });
    expect(nested.result).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_URL' } });
    expect(coordinator.playlistBrowser('child')).toBeUndefined();
    expect(coordinator.playlistBrowser('preview')).toBe('firefox');
    const cached = await coordinator.fetch({ requestId: 'again', url, settings: current });
    expect(cached.result.ok).toBe(true);
    expect(coordinator.playlistBrowser('again')).toBe('firefox');
    expect(coordinator.playlistBrowser('preview')).toBeUndefined();
    expect(fetch).toHaveBeenCalledOnce();
    await coordinator.fetch({ requestId: 'anonymous', url, settings });
    expect(coordinator.playlistBrowser('anonymous')).toBe('none');
    coordinator.dispose();
  });

  it('prefetches copied URLs and serves a later visible fetch from cache', async () => {
    const fetchMock = vi.fn(
      async (requestId: string, url: string): Promise<IpcResult<VideoMetadata>> => ({
        ok: true,
        data: metadata(requestId, url)
      })
    );
    const cancelMock = vi.fn();
    const coordinator = new VideoMetadataCoordinator(
      { fetch: fetchMock, cancel: cancelMock } as unknown as VideoMetadataService,
      () => settings,
      createTempDirectory()
    );

    coordinator.startClipboardWatcher();
    clipboardText = 'watch https://example.com/video now';
    await vi.advanceTimersByTimeAsync(1100);
    await Promise.resolve();

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const response = await coordinator.fetch({
      requestId: 'visible-request',
      url: 'https://example.com/video',
      settings
    });

    expect(response.source).toBe('prefetch_cache');
    expect(response.result.ok).toBe(true);
    if (!response.result.ok) {
      throw new Error('Expected cached metadata result.');
    }

    expect(response.result.data.requestId).toBe('visible-request');
    expect(response.result.data.url).toBe('https://example.com/video');
    expect(cancelMock).not.toHaveBeenCalled();
  });

  it('attaches a visible fetch to an in-flight hidden prefetch', async () => {
    const hiddenResult = deferred<IpcResult<VideoMetadata>>();
    const fetchMock = vi.fn((_requestId: string, url: string) =>
      hiddenResult.promise.then(
        (result) =>
          ({
            ...result,
            data: result.ok ? metadata(_requestId, url) : undefined
          }) as IpcResult<VideoMetadata>
      )
    );
    const coordinator = new VideoMetadataCoordinator(
      { fetch: fetchMock, cancel: vi.fn() } as unknown as VideoMetadataService,
      () => settings,
      createTempDirectory()
    );

    coordinator.startClipboardWatcher();
    clipboardText = 'https://example.com/video';
    await vi.advanceTimersByTimeAsync(1100);
    await Promise.resolve();

    const responsePromise = coordinator.fetch({
      requestId: 'visible-request',
      url: 'https://example.com/video',
      settings
    });

    let settled = false;
    void responsePromise.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    hiddenResult.resolve({ ok: true, data: metadata('hidden-request') });
    const response = await responsePromise;

    expect(response.source).toBe('prefetch_attach');
    expect(response.result.ok).toBe(true);
    if (!response.result.ok) {
      throw new Error('Expected attached metadata result.');
    }

    expect(response.result.data.requestId).toBe('visible-request');
  });

  it('detaches a visible request without cancelling the hidden prefetch', async () => {
    const hiddenResult = deferred<IpcResult<VideoMetadata>>();
    const cancelMock = vi.fn();
    const fetchMock = vi.fn(async (_requestId: string, url: string) => {
      const result = await hiddenResult.promise;
      return result.ok ? { ok: true, data: metadata(_requestId, url) } : result;
    });
    const coordinator = new VideoMetadataCoordinator(
      { fetch: fetchMock, cancel: cancelMock } as unknown as VideoMetadataService,
      () => settings,
      createTempDirectory()
    );

    coordinator.startClipboardWatcher();
    clipboardText = 'https://example.com/video';
    await vi.advanceTimersByTimeAsync(1100);
    await Promise.resolve();

    const responsePromise = coordinator.fetch({
      requestId: 'visible-request',
      url: 'https://example.com/video',
      settings
    });
    await Promise.resolve();

    coordinator.cancel('visible-request');
    expect(cancelMock).not.toHaveBeenCalled();

    hiddenResult.resolve({ ok: true, data: metadata('hidden-request') });
    await responsePromise;
  });

  it('clears pure hidden in-flight cache entries by cancelling them', async () => {
    const hiddenResult = deferred<IpcResult<VideoMetadata>>();
    const cancelMock = vi.fn();
    const fetchMock = vi.fn(async (_requestId: string, url: string) => {
      const result = await hiddenResult.promise;
      return result.ok ? { ok: true, data: metadata(_requestId, url) } : result;
    });
    const coordinator = new VideoMetadataCoordinator(
      { fetch: fetchMock, cancel: cancelMock } as unknown as VideoMetadataService,
      () => settings,
      createTempDirectory()
    );

    coordinator.startClipboardWatcher();
    clipboardText = 'https://example.com/video';
    await vi.advanceTimersByTimeAsync(1100);
    await Promise.resolve();

    coordinator.clearCacheEntries();

    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(coordinator.hasClearableCacheEntries()).toBe(false);
    hiddenResult.resolve({ ok: false, error: { code: 'CANCELLED', message: 'Cancelled' } });
  });

  it('never lets a retiring hidden fetch evict a refreshed visible request on the next copy', async () => {
    const hidden = deferred<IpcResult<VideoMetadata>>();
    const refreshed = deferred<IpcResult<VideoMetadata>>();
    const fetch = vi
      .fn()
      .mockReturnValueOnce(hidden.promise)
      .mockReturnValueOnce(refreshed.promise)
      .mockResolvedValue({ ok: true, data: metadata('next') });
    const cancel = vi.fn();
    const coordinator = new VideoMetadataCoordinator(
      { fetch, cancel } as unknown as VideoMetadataService,
      () => settings,
      createTempDirectory()
    );
    coordinator.startClipboardWatcher();
    clipboardText = 'https://example.com/first';
    await vi.advanceTimersByTimeAsync(1100);
    const request = { requestId: 'refresh', url: clipboardText, settings };
    const primary = coordinator.fetch({ ...request, forceRefresh: true });
    clipboardText = 'https://example.com/second';
    await vi.advanceTimersByTimeAsync(1100);
    const attachment = coordinator.fetch({ ...request, requestId: 'new-attachment' });
    hidden.resolve({ ok: false, error: { code: 'CANCELLED', message: 'Stopped' } });
    refreshed.resolve({ ok: true, data: metadata('refresh') });
    expect((await primary).result.ok).toBe(true);
    expect((await attachment).source).toBe('prefetch_attach');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(cancel).toHaveBeenCalledExactlyOnceWith(fetch.mock.calls[0][0]);
    await coordinator.dispose();
  });

  it.each(['clear', 'refresh', 'replace'])(
    'joins a cancelled hidden prefetch during shutdown after cache %s',
    async (action) => {
      const hidden = deferred<IpcResult<VideoMetadata>>();
      const fetch = vi
        .fn()
        .mockReturnValueOnce(hidden.promise)
        .mockResolvedValue({ ok: true, data: metadata('replacement') });
      const cancel = vi.fn();
      const coordinator = new VideoMetadataCoordinator(
        { fetch, cancel } as unknown as VideoMetadataService,
        () => settings,
        createTempDirectory()
      );
      coordinator.startClipboardWatcher();
      clipboardText = 'https://example.com/one';
      await vi.advanceTimersByTimeAsync(1100);
      const request = { requestId: 'visible', url: clipboardText, settings };
      if (action === 'clear') coordinator.clearCacheEntries();
      else if (action === 'refresh') await coordinator.fetch({ ...request, forceRefresh: true });
      else {
        clipboardText = 'https://example.com/two';
        await vi.advanceTimersByTimeAsync(1100);
      }
      expect(cancel).toHaveBeenCalledWith(fetch.mock.calls[0][0]);
      const count = fetch.mock.calls.length;
      const stopped = vi.fn();
      const done = coordinator.dispose().then(stopped);
      await vi.advanceTimersByTimeAsync(0);
      expect(stopped).not.toHaveBeenCalled();
      expect((await coordinator.fetch(request)).result).toMatchObject({
        ok: false,
        error: { code: 'CANCELLED' }
      });
      expect(fetch).toHaveBeenCalledTimes(count);
      hidden.resolve({ ok: false, error: { code: 'CANCELLED', message: 'Cancelled' } });
      await done;
      expect(stopped).toHaveBeenCalledOnce();
    }
  );

  it('reports retained size for settled metadata cache entries and clears them', async () => {
    const fetchMock = vi.fn(
      async (requestId: string, url: string): Promise<IpcResult<VideoMetadata>> => ({
        ok: true,
        data: {
          ...metadata(requestId, url),
          description: 'prefetched metadata payload'
        }
      })
    );
    const coordinator = new VideoMetadataCoordinator(
      { fetch: fetchMock, cancel: vi.fn() } as unknown as VideoMetadataService,
      () => settings,
      createTempDirectory()
    );

    coordinator.startClipboardWatcher();
    clipboardText = 'https://example.com/video';
    await vi.advanceTimersByTimeAsync(1100);
    await Promise.resolve();

    expect(coordinator.hasClearableCacheEntries()).toBe(true);
    expect(coordinator.getClearableCacheSizeBytes()).toBeGreaterThan(0);

    coordinator.clearCacheEntries();

    expect(coordinator.hasClearableCacheEntries()).toBe(false);
    expect(coordinator.getClearableCacheSizeBytes()).toBe(0);
  });
});
