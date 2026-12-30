import { describe, expect, it } from 'vitest';
import { resolvePinnedLog } from '@renderer/v2/logSource';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadHistoryEntry, QueueItem, VideoMetadata } from '@shared/types';

const preview: VideoMetadata = {
  requestId: 'preview',
  title: 'Waiting for export',
  url: 'https://example.test/waiting',
  fetchLogPath: 'preview.log',
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  fpsOptions: [],
  formats: []
};
const queued: QueueItem = {
  id: 'item',
  status: 'pending',
  metadata: { ...preview, requestId: 'queued', title: 'Queued', fetchLogPath: 'queued-fetch.log' },
  settings: createDefaultSettings('/downloads'),
  exportSettings: DEFAULT_EXPORT_SETTINGS,
  createdAt: '2026-10-10T00:00:00Z',
  updatedAt: '2026-10-10T00:00:00Z'
};
const entry: DownloadHistoryEntry = {
  ...queued,
  id: 'attempt',
  queueItemId: queued.id,
  status: 'completed',
  logPath: 'complete.log'
};
const base: Parameters<typeof resolvePinnedLog>[0] = {
  target: null,
  queue: [queued],
  history: [entry],
  preview,
  fetchLog: null,
  progressById: {}
};
const selectQueue = { type: 'queue', itemId: queued.id } as const;
const selectHistory = { type: 'history', entryId: entry.id } as const;
const running: QueueItem = {
  ...queued,
  historyEntryId: entry.id,
  status: 'active',
  logPath: 'prior.log'
};
const progressById = {
  [queued.id]: { stage: 'downloading' as const, stageLabel: 'Downloading', logPath: 'live.log' }
};

describe('V2 log priority', () => {
  it('treats previews downloaded in a parallel slot as consumed', () => {
    const parallel = { ...running, id: 'parallel', metadata: preview };
    const logs = { ...base, queue: [running, parallel], progressById };
    expect(resolvePinnedLog(logs)?.logPath).toBe('live.log');
    expect(
      resolvePinnedLog({
        ...logs,
        target: { type: 'queue', itemId: parallel.id },
        progressById: {
          ...progressById,
          parallel: { ...progressById[queued.id], logPath: 'parallel.log' }
        }
      })?.logPath
    ).toBe('parallel.log');
  });

  it('uses the selected queue item fetch log before download and live log during download', () => {
    expect(resolvePinnedLog({ ...base, target: selectQueue })).toEqual({
      source: 'queue',
      title: queued.metadata.title,
      logPath: 'queued-fetch.log'
    });
    expect(
      resolvePinnedLog({
        ...base,
        target: selectQueue,
        queue: [running],
        progressById
      })?.logPath
    ).toBe('live.log');
  });

  it('uses only the running attempt linked to the selected history entry', () => {
    const selected = { ...base, target: selectHistory, queue: [running], progressById };
    expect(resolvePinnedLog(selected)?.logPath).toBe('complete.log');
    expect(
      resolvePinnedLog({
        ...selected,
        history: [{ ...entry, status: 'started', logPath: undefined }]
      })
    ).toEqual({ source: 'history', title: queued.metadata.title, logPath: 'live.log' });
  });

  it('shows the empty state rather than an unrelated preview or recent log for a selection', () => {
    const metadata = { ...queued.metadata, fetchLogPath: undefined };
    expect(
      resolvePinnedLog({ ...base, target: selectQueue, queue: [{ ...queued, metadata }] })
    ).toBeNull();
    expect(
      resolvePinnedLog({
        ...base,
        target: selectHistory,
        history: [{ ...entry, metadata, logPath: undefined }]
      })
    ).toBeNull();
  });

  it('retains the waiting preview over a different active download even with hidden history', () => {
    expect(resolvePinnedLog({ ...base, history: [], queue: [running], progressById })).toEqual({
      source: 'preview',
      title: preview.title,
      logPath: 'preview.log'
    });
    expect(
      resolvePinnedLog({
        ...base,
        preview: null,
        fetchLog: {
          state: 'started',
          requestId: 'new',
          url: preview.url,
          logPath: 'fresh.log',
          timestamp: queued.createdAt
        }
      })?.logPath
    ).toBe('fresh.log');
  });

  it('follows an open playlist item until the user returns to the list or selects a saved item', () => {
    const track = { parentId: preview.requestId, metadata: queued.metadata };
    expect(resolvePinnedLog({ ...base, track })?.logPath).toBe('queued-fetch.log');
    expect(resolvePinnedLog({ ...base, track, target: selectHistory })?.logPath).toBe(
      'complete.log'
    );
    expect(resolvePinnedLog({ ...base, track: undefined })?.logPath).toBe('preview.log');
    expect(
      resolvePinnedLog({
        ...base,
        track,
        queue: [{ ...running, playlistRequestId: preview.requestId }],
        progressById
      })?.logPath
    ).toBe('live.log');
  });

  it('follows a preview or playlist when the corresponding queue download starts', () => {
    for (const item of [
      { ...running, metadata: preview },
      { ...running, playlistRequestId: preview.requestId }
    ]) {
      expect(resolvePinnedLog({ ...base, queue: [item], progressById })?.logPath).toBe('live.log');
    }
  });

  it('looks up the newest stored log after the preview has been used or cleared', () => {
    expect(resolvePinnedLog({ ...base, preview: null })).toBeUndefined();
    expect(resolvePinnedLog({ ...base, consumedPreviewId: preview.requestId })).toBeUndefined();
  });
});
