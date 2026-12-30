import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { IPC_CHANNELS } from '@shared/ipc';
import { playlistKey, summarizePlaylist } from '@shared/playlist';
import type {
  CookieBrowser,
  FetchMetadataRequest,
  FetchMetadataResponse,
  QueueAddPlaylistRequest,
  VideoMetadata
} from '@shared/types';
import { DownloadService } from '@main/services/downloadService';
import { BinaryService } from '@main/services/binaryService';
import { HistoryService } from '@main/services/historyService';
import { QueueService } from '@main/services/queueService';
import { VideoMetadataCoordinator } from '@main/services/videoMetadataCoordinator';
import type { VideoMetadataService } from '@main/services/videoMetadataService';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('electron', () => ({
  app: { getPath: () => '' },
  webContents: { getAllWebContents: () => [{ isDestroyed: () => false, send }] }
}));

const sender = { isDestroyed: () => false } as WebContents;
const entries = [
  { id: '1', title: 'First: song', url: 'https://youtu.be/abcdefg1234', duration: 90 },
  { id: '2', title: 'Private', url: '', unavailable: true },
  { id: '3', title: 'Second', url: 'https://www.youtube.com/watch?v=zyxwvut1234' },
  { id: '4', title: 'Repeated', url: 'https://music.youtube.com/watch?v=abcdefg1234&list=PL' }
];
const playlist: VideoMetadata = {
  requestId: 'playlist',
  title: 'Summer',
  url: 'https://www.youtube.com/playlist?list=PL',
  playlist: { entries },
  fetchLogPath: 'playlist.log',
  formats: [],
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  fpsOptions: []
};
const request: QueueAddPlaylistRequest = {
  metadata: playlist,
  settings: createDefaultSettings('/downloads'),
  exportSettings: {
    ...DEFAULT_EXPORT_SETTINGS,
    trimStartSeconds: 3,
    trimEndSeconds: 27,
    resolution: 4320,
    frameRate: 120,
    savePath: join('/exports', 'Summer.mp4')
  },
  indices: [3, 2, 1, 0],
  includeDuplicates: false
};

function resolved({ requestId, url }: FetchMetadataRequest): FetchMetadataResponse {
  return {
    requestId,
    logPath: 'fetch.log',
    source: 'fresh',
    result: {
      ok: true,
      data: {
        requestId,
        url,
        title: 'Resolved',
        containers: [],
        videoCodecs: [],
        audioCodecs: [],
        fpsOptions: [30],
        formats: [{ id: '1', height: 1080, fps: 30, extension: 'mp4' }]
      }
    }
  };
}

const metadata = {
  fetch: vi.fn<(request: FetchMetadataRequest) => Promise<FetchMetadataResponse>>(),
  cancel: vi.fn(),
  playlistBrowser: vi.fn<(id: string) => CookieBrowser | undefined>()
};
const downloads = { start: vi.fn(), cancel: vi.fn() };
let directory: string;
let history: HistoryService;
let service: QueueService;

function createQueue(current = request.settings): QueueService {
  return new QueueService(
    downloads as unknown as DownloadService,
    history,
    join(directory, 'queue.json'),
    metadata,
    { getSettings: () => current }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  directory = mkdtempSync(join(tmpdir(), 'cosmo-playlist-queue-'));
  history = new HistoryService(join(directory, 'history.json'));
  service = createQueue();
  metadata.fetch.mockImplementation(async (input) => resolved(input));
  downloads.start.mockResolvedValue({
    ok: true,
    data: { outputPath: 'video.mp4', logPath: 'download.log' }
  });
});

afterEach(async () => {
  await service.dispose();
  await history.dispose();
  rmSync(directory, { recursive: true, force: true });
});

describe('playlist queue', () => {
  it('frees a skipped worker while its metadata owner is still waiting', async () => {
    downloads.start.mockResolvedValueOnce({
      ok: true,
      data: { stage: 'completed', outputPath: 'video.mp4' }
    });
    const pending = Promise.withResolvers<FetchMetadataResponse['result']>();
    const fetch = vi.fn(async (requestId: string, url: string) => {
      if (requestId === 'preview') return pending.promise;
      return resolved({ requestId, url, settings: request.settings }).result;
    });
    const cancel = vi.fn();
    const coordinator = new VideoMetadataCoordinator(
      { fetch, cancel } as unknown as VideoMetadataService,
      () => request.settings,
      directory
    );
    await service.dispose();
    service = new QueueService(
      downloads as unknown as DownloadService,
      history,
      join(directory, 'queue.json'),
      coordinator
    );
    const preview = { requestId: 'preview', url: entries[0].url, settings: request.settings };
    const waiting = coordinator.fetch(preview);
    try {
      service.addPlaylist({ ...request, indices: [0, 2] });
      const [first, second] = service.getSnapshot().items;
      service.start(sender);
      expect(fetch).toHaveBeenCalledOnce();
      service.skipActive(first.id);
      await vi.waitFor(() => expect(service.hasActiveItem()).toBe(false));
      expect(cancel).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(downloads.start).toHaveBeenCalledOnce();
      const terminal = send.mock.calls.filter(
        ([channel, event]) => channel === IPC_CHANNELS.queue.progress && event.cleared
      );
      expect(terminal.map(([, event]) => [event.itemId, event.progress.stage])).toEqual([
        [first.id, 'cancelled'],
        [second.id, 'completed']
      ]);
    } finally {
      pending.resolve(resolved(preview).result);
      expect((await waiting).result.ok).toBe(true);
      await coordinator.dispose();
    }
  });
  it.each([
    ['none', 'firefox', 'firefox', 'none'],
    ['chrome', 'firefox', 'firefox', 'none'],
    ['firefox', 'firefox', 'none', 'none'],
    ['firefox', 'none', 'firefox', 'none'],
    ['firefox', 'firefox', 'firefox', 'firefox']
  ] as const)(
    'limits playlist cookies across history (%s), request (%s) and preferences (%s)',
    async (saved, requested, current, expected) => {
      history.recordFetch({
        ...request,
        settings: { ...request.settings, cookiesBrowser: saved },
        status: 'fetched',
        logPath: 'playlist.log'
      });
      // A second fetch of the same URL must not replace the first request's consent.
      history.recordFetch({
        ...request,
        metadata: { ...playlist, requestId: 'other' },
        settings: { ...request.settings, cookiesBrowser: 'chrome' },
        status: 'fetched',
        logPath: 'playlist.log'
      });
      await history.dispose();
      await service.dispose();
      history = new HistoryService(join(directory, 'history.json'));
      service = createQueue({ ...request.settings, cookiesBrowser: current });
      service.addPlaylist({
        ...request,
        settings: { ...request.settings, cookiesBrowser: requested },
        indices: [0]
      });
      expect(service.getSnapshot().items[0].settings.cookiesBrowser).toBe(expected);
      await service.dispose();
      service = createQueue({ ...request.settings, cookiesBrowser: 'firefox' });
      service.start(sender);
      await vi.waitFor(() => expect(service.hasActiveItem()).toBe(false));
      expect(metadata.fetch.mock.calls[0][0].settings.cookiesBrowser).toBe(expected);
      expect(downloads.start.mock.calls[0][1].settings.cookiesBrowser).toBe(expected);
    }
  );

  it('allows only the matching live preview when playlist history is absent', async () => {
    const settings = { ...request.settings, cookiesBrowser: 'firefox' as const };
    const parent = history.recordFetch({ ...request, status: 'fetched', logPath: 'playlist.log' });
    history.remove(parent.id);
    await service.dispose();
    service = createQueue(settings);
    metadata.playlistBrowser.mockImplementation((id) => (id === 'live' ? 'firefox' : undefined));
    service.addPlaylist({ ...request, indices: [0], settings });
    service.addPlaylist({
      ...request,
      metadata: { ...playlist, requestId: 'live' },
      indices: [2],
      settings
    });
    expect(service.getSnapshot().items.map((item) => item.settings.cookiesBrowser)).toEqual([
      'none',
      'firefox'
    ]);
  });

  it('counts repeats within the playlist and already queued videos using the same identity', () => {
    expect(playlistKey(entries[0].url)).toBe(playlistKey(entries[3].url));
    expect(summarizePlaylist(entries, [], request.indices)).toMatchObject({
      available: 3,
      unavailable: 1,
      duplicates: 1
    });
    expect(service.addPlaylist({ ...request, indices: [2] })).toMatchObject({
      ok: true,
      data: { added: 1 }
    });
    expect(summarizePlaylist(entries, service.getSnapshot().items, request.indices)).toMatchObject({
      duplicates: 2
    });
    expect(service.addPlaylist(request)).toMatchObject({
      ok: true,
      data: { added: 1, skipped: 3 }
    });
    expect(service.addPlaylist({ ...request, includeDuplicates: true })).toMatchObject({
      ok: true,
      data: { added: 3, skipped: 1 }
    });
    expect(service.getSnapshot().items.map((item) => item.metadata.title)).toEqual([
      'Second',
      'First: song',
      'First: song',
      'Second',
      'Repeated'
    ]);
    expect(new Set(service.getSnapshot().items.map((item) => item.id)).size).toBe(5);
  });

  it('queues one ordered, persistent batch without fetching streams or creating history', async () => {
    const added = service.addPlaylist(request);
    expect(added).toMatchObject({ ok: true, data: { added: 2, skipped: 2 } });
    expect(
      send.mock.calls.filter(([channel]) => channel === IPC_CHANNELS.queue.snapshot)
    ).toHaveLength(1);
    expect(history.get()).toHaveLength(0);
    expect(metadata.fetch).not.toHaveBeenCalled();
    expect(downloads.start).not.toHaveBeenCalled();
    await service.dispose();
    service = createQueue();
    const [first, second] = service.getSnapshot().items;
    expect(first.playlistRequestId).toBe(playlist.requestId);
    expect(first.metadata.playlistEntry).toBe(true);
    expect(first.metadata.playlist).toBeUndefined();
    expect(first.metadata.fetchLogPath).toBeUndefined();
    expect(first.metadata.requestId).not.toBe(playlist.requestId);
    expect(first.metadata.requestId).not.toBe(second.metadata.requestId);
    expect(first.requestedOutputPath).toBe(join('/exports', 'First song.mp4'));
    expect(second.requestedOutputPath).toBe(join('/exports', 'Second.mp4'));
    expect(first.exportSettings).toMatchObject({
      trimStartSeconds: 0,
      resolution: 4320,
      frameRate: 120
    });
    expect(first.exportSettings.trimEndSeconds).toBeUndefined();
  });

  it('resolves formats on demand, applies source limits and keeps playlist history intact', async () => {
    const parent = history.recordFetch({ ...request, status: 'fetched', logPath: 'playlist.log' });
    service.addPlaylist({ ...request, indices: [0] });
    service.start(sender);
    await vi.waitFor(() => expect(service.hasActiveItem()).toBe(false));
    expect(metadata.fetch).toHaveBeenCalledWith(
      expect.objectContaining({ url: entries[0].url, allowPlaylist: false })
    );
    expect(downloads.start).toHaveBeenCalledWith(
      sender,
      expect.objectContaining({
        metadata: expect.objectContaining({
          title: 'Resolved',
          url: entries[0].url,
          playlistTitle: playlist.title,
          playlistIndex: 1,
          fetchLogPath: 'fetch.log'
        }),
        exportSettings: expect.objectContaining({ resolution: 1080, frameRate: 'auto' }),
        outputPath: join('/exports', 'First song.mp4')
      }),
      expect.anything()
    );
    expect(history.find(parent.id)).toMatchObject({ status: 'fetched', metadata: playlist });
    expect(history.get()).toHaveLength(2);
    expect(history.get().find((entry) => entry.id !== parent.id)).toMatchObject({
      status: 'completed',
      metadata: { title: 'Resolved' },
      logPath: 'download.log'
    });
    expect(service.getSnapshot().items).toHaveLength(0);
  });

  it.each(['pause', 'cancelActive', 'skipActive'] as const)(
    'honors %s while metadata is pending',
    async (action) => {
      let finish!: () => void;
      metadata.fetch.mockImplementationOnce(
        (input) =>
          new Promise((resolve) => {
            finish = () => resolve(resolved(input));
          })
      );
      service.addPlaylist({ ...request, indices: [0] });
      service.start(sender);
      service[action]();
      expect(metadata.cancel).toHaveBeenCalledWith(metadata.fetch.mock.calls[0][0].requestId);
      expect(downloads.cancel).not.toHaveBeenCalled();
      finish();
      await vi.waitFor(() => expect(service.hasActiveItem()).toBe(false));
      expect(downloads.start).not.toHaveBeenCalled();
      expect(service.getSnapshot().items.map((item) => item.status)).toEqual(
        action === 'pause' ? ['paused'] : []
      );
    }
  );

  it('keeps a failed member retryable and continues with later items', async () => {
    metadata.fetch.mockResolvedValueOnce({
      requestId: 'failed',
      source: 'fresh',
      logPath: 'unavailable.log',
      result: { ok: false, error: { code: 'PROCESS_FAILED', message: 'Unavailable' } }
    });
    service.addPlaylist(request);
    service.start(sender);
    await vi.waitFor(() => expect(service.hasActiveItem()).toBe(false));
    const [failed] = service.getSnapshot().items;
    expect(failed).toMatchObject({
      status: 'failed',
      logPath: 'unavailable.log',
      error: 'Unavailable'
    });
    expect(downloads.start).toHaveBeenCalledTimes(1);
    await service.retry(failed.id);
    service.start(sender);
    await vi.waitFor(() => expect(service.hasActiveItem()).toBe(false));
    expect(metadata.fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ forceRefresh: true })
    );
    expect(downloads.start).toHaveBeenCalledTimes(2);
  });

  it('rejects playlist parents as single downloads and rejects invalid selections', async () => {
    const parent = history.recordFetch({ ...request, status: 'fetched', logPath: 'playlist.log' });
    expect(service.addPlaylist({ ...request, indices: [0, 9] }).ok).toBe(false);
    expect((await service.add(request)).ok).toBe(false);
    expect(service.addFromHistory(parent).ok).toBe(false);
    expect(service.getSnapshot().items).toHaveLength(0);
    const downloadService = new DownloadService(new BinaryService());
    expect(await downloadService.start(sender, request)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' }
    });
  });
});
