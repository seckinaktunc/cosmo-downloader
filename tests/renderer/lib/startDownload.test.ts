import { dialog } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowQueueItem } from '@main/services/desktopPreferences';
import { matchingQueueItem } from '@renderer/lib/playlistQueue';
import { startSelectedDownload } from '@renderer/lib/startDownload';
import { useDownloadStore } from '@renderer/stores/downloadStore';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type {
  DownloadHistoryEntry,
  IpcResult,
  QueueAddRequest,
  QueueItem,
  QueueSnapshot
} from '@shared/types';

vi.mock('electron', () => ({ dialog: { showMessageBox: vi.fn() } }));
vi.mock('@main/appIdentity', () => ({ APP_NAME: 'Cosmo Downloader', APP_ICON: 'app.png' }));
vi.mock('@main/services/thumbnailService', () => ({ fetchThumbnailImage: vi.fn() }));

const settings = createDefaultSettings('/downloads');
const queued: QueueItem = {
  id: 'mp4',
  metadata: {
    requestId: 'request',
    title: 'Track',
    url: 'https://example.com/track',
    containers: [],
    videoCodecs: [],
    audioCodecs: [],
    fpsOptions: [],
    formats: []
  },
  exportSettings: { ...DEFAULT_EXPORT_SETTINGS, savePath: '/downloads/Track.mp4' },
  settings,
  status: 'pending',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
};
const audio: DownloadHistoryEntry = {
  ...queued,
  id: 'edited',
  status: 'fetched',
  exportSettings: { ...DEFAULT_EXPORT_SETTINGS, outputFormat: 'mp3', savePath: '/music/Track.mp3' }
};

describe('Start with a matching source', () => {
  const start = vi.fn(async () => {});
  const retry = vi.fn(async () => true);

  beforeEach(() => {
    useQueueStore.setState({ items: [queued], paused: false, start, retry });
    useHistoryStore.setState({ entries: [audio] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    useQueueStore.setState(useQueueStore.getInitialState(), true);
    useHistoryStore.setState(useHistoryStore.getInitialState(), true);
    useDownloadStore.setState(useDownloadStore.getInitialState(), true);
  });

  it.each([
    { policy: 'ask', response: 0, allowed: false },
    { policy: 'ask', response: 1, allowed: true },
    { policy: 'allow', allowed: true },
    { policy: 'skip', allowed: false }
  ] as const)('honors $policy ($response) for edited previews and history', async (choice) => {
    const current = { ...settings, duplicateQueueItems: choice.policy };
    for (const type of ['preview', 'history'] as const) {
      vi.clearAllMocks();
      useQueueStore.setState({ items: [queued] });
      if (choice.policy === 'ask')
        vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({
          response: choice.response,
          checkboxChecked: false
        });
      const insert = async (request: QueueAddRequest): Promise<IpcResult<QueueSnapshot>> => {
        if (!(await allowQueueItem(current, [queued], request.metadata))) {
          return { ok: false, error: { code: 'CANCELLED', message: 'Skipped' } };
        }
        const added = { ...queued, ...request, id: 'mp3', status: 'pending' as const };
        return { ok: true, data: { items: [queued, added], paused: false } };
      };
      const add = vi.fn(insert);
      const requeue = vi.fn(() => insert(audio));
      vi.stubGlobal('window', { cosmo: { queue: { add }, history: { requeue } } });
      await startSelectedDownload(
        {
          metadata: audio.metadata,
          exportSettings: audio.exportSettings,
          target: type === 'preview' ? { type } : { type, entryId: audio.id }
        },
        current
      );
      if (type === 'preview') {
        expect(add).toHaveBeenCalledExactlyOnceWith({
          metadata: audio.metadata,
          exportSettings: audio.exportSettings,
          settings: current
        });
        expect(requeue).not.toHaveBeenCalled();
      } else {
        expect(requeue).toHaveBeenCalledExactlyOnceWith({ entryId: audio.id });
        expect(add).not.toHaveBeenCalled();
      }
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(choice.policy === 'ask' ? 1 : 0);
      expect(start).toHaveBeenCalledTimes(choice.allowed ? 1 : 0);
      expect(retry).not.toHaveBeenCalled();
    }
  });

  it('reuses an exact match even if a different export for that request appeared first', async () => {
    const match = {
      ...queued,
      id: 'failed',
      status: 'failed' as const,
      exportSettings: audio.exportSettings
    };
    useQueueStore.setState({ items: [queued, match] });
    await startSelectedDownload(
      {
        target: { type: 'history', entryId: audio.id },
        metadata: audio.metadata,
        exportSettings: audio.exportSettings
      },
      settings
    );
    expect(retry).toHaveBeenCalledExactlyOnceWith(match.id);
    expect(start).toHaveBeenCalledOnce();
  });

  it('always targets the selected job and never substitutes another after removal', async () => {
    const selected = { ...queued, id: 'selected', status: 'failed' as const };
    useQueueStore.setState({ items: [queued, selected] });
    const request = {
      target: { type: 'queue' as const, itemId: selected.id },
      metadata: selected.metadata,
      exportSettings: selected.exportSettings
    };
    await startSelectedDownload(request, settings);
    useQueueStore.setState({ items: [queued] });
    await startSelectedDownload(request, settings);
    expect(retry).toHaveBeenCalledExactlyOnceWith(selected.id);
    expect(start).toHaveBeenCalledOnce();
  });

  it.each([
    { trimStartSeconds: 2 },
    { trimEndSeconds: 10 },
    { videoCodec: 'vp9' },
    { resolution: 720 },
    { videoBitrate: 8 },
    { audioBitrate: 192 },
    { audioCodec: 'aac' },
    { frameRate: 24 },
    { savePath: '/other/Track.mp4' }
  ] as const)('does not reuse a job after a change to %o', (edit) => {
    const request = { settings, exportSettings: { ...queued.exportSettings, ...edit } };
    expect(matchingQueueItem([queued], queued.metadata, undefined, request)).toBeUndefined();
  });

  it('uses the actual output override, automatic filename and folder preference', () => {
    const request = { settings, exportSettings: DEFAULT_EXPORT_SETTINGS };
    const custom = { ...queued, requestedOutputPath: '/other/Track.mp4' };
    const folder = { ...queued, settings: { ...settings, createFolderPerDownload: true } };
    expect(
      matchingQueueItem([custom, folder], queued.metadata, undefined, request)
    ).toBeUndefined();
    expect(matchingQueueItem([custom, folder, queued], queued.metadata, undefined, request)).toBe(
      queued
    );
  });
});
