import { describe, expect, it } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadHistoryEntry, QueueItem, VideoMetadata } from '@shared/types';
import { resolveSummaryMedia } from '@renderer/hooks/useSummaryMedia';

function metadata(id: string): VideoMetadata {
  return {
    requestId: id,
    title: id,
    url: `https://example.org/${id}`,
    containers: [],
    videoCodecs: [],
    audioCodecs: [],
    fpsOptions: [],
    formats: []
  };
}

const saved = {
  exportSettings: DEFAULT_EXPORT_SETTINGS,
  settings: createDefaultSettings('/downloads'),
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
};
const preview = metadata('preview');
const queued: QueueItem = {
  ...saved,
  id: 'queued',
  metadata: metadata('queued'),
  status: 'pending'
};
const active: QueueItem = {
  ...saved,
  id: 'active',
  metadata: metadata('active'),
  status: 'active'
};
const entry: DownloadHistoryEntry = {
  ...saved,
  id: 'saved',
  metadata: metadata('saved'),
  status: 'completed'
};

describe('media shown in the bottom bar and overview', () => {
  it('shows the running queue item over a saved selection, then restores the selection', () => {
    const target = { type: 'history', entryId: entry.id } as const;
    expect(resolveSummaryMedia(target, preview, [active], active.id, [entry])).toEqual({
      source: 'queue',
      active: true,
      item: active,
      metadata: active.metadata
    });
    expect(resolveSummaryMedia(target, preview, [], undefined, [entry])).toEqual({
      source: 'history',
      item: entry,
      metadata: entry.metadata
    });
  });

  it('distinguishes a selected queue item from the active download', () => {
    const target = { type: 'queue', itemId: queued.id } as const;
    expect(resolveSummaryMedia(target, preview, [queued, active], active.id, [])).toMatchObject({
      item: active,
      active: true
    });
    expect(resolveSummaryMedia(target, preview, [queued], undefined, [])).toEqual({
      source: 'queue',
      active: false,
      item: queued,
      metadata: queued.metadata
    });
  });

  it('falls back to a preview or empty overview when saved items disappear', () => {
    const removed = { type: 'history', entryId: 'removed' } as const;
    expect(resolveSummaryMedia(removed, preview, [], active.id, [])).toEqual({
      source: 'preview',
      metadata: preview
    });
    expect(resolveSummaryMedia(null, null, [queued], undefined, [entry])).toEqual({
      source: 'preview',
      metadata: null
    });
  });
});
