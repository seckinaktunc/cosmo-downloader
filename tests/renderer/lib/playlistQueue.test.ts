import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { QueueItem, VideoMetadata } from '@shared/types';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import {
  matchingPlaylistTrack,
  matchingQueueItem,
  usePlaylistQueue
} from '@renderer/lib/playlistQueue';

const settings = createDefaultSettings('/downloads');
const track: VideoMetadata = {
  requestId: 'song',
  title: 'Song',
  url: 'https://youtu.be/abcdefg1234',
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  fpsOptions: [],
  formats: []
};
const queued: QueueItem = {
  id: 'first',
  metadata: track,
  exportSettings: DEFAULT_EXPORT_SETTINGS,
  settings,
  status: 'pending',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
};
const playlist: VideoMetadata = {
  ...track,
  requestId: 'playlist',
  title: 'Playlist',
  url: 'https://www.youtube.com/playlist?list=PL',
  playlist: {
    entries: [
      { id: '1', title: 'Song', url: 'https://music.youtube.com/watch?v=abcdefg1234&list=PL' },
      { id: '2', title: 'Next', url: 'https://example.com/next' },
      { id: '3', title: 'Private', url: '', unavailable: true }
    ]
  }
};

describe('matchingQueueItem', () => {
  const retained = { ...queued, id: 'done', status: 'completed' as const };
  const duplicate = { ...queued, id: 'second', metadata: { ...track, requestId: 'refetched' } };

  it('only matches retained completed items when explicitly selected', () => {
    expect(matchingQueueItem([retained], track, undefined, queued)).toBeUndefined();
    expect(matchingQueueItem([retained, queued], track, undefined, queued)).toBe(queued);
    expect(matchingQueueItem([retained, queued], track, retained.id, queued)).toBe(retained);
  });

  it('uses a request ID for Start but requires a unique match or an explicit ID to remove', () => {
    const items = [queued, duplicate];
    expect(matchingQueueItem(items, duplicate.metadata, undefined, queued)).toBe(duplicate);
    expect(matchingQueueItem(items, { ...track, requestId: 'fresh' }, undefined, queued)).toBe(
      queued
    );
    expect(matchingQueueItem(items, track, duplicate.id, queued, 'remove')).toBe(duplicate);
    expect(matchingQueueItem(items, track, undefined, queued, 'remove')).toBeUndefined();
    expect(matchingQueueItem([duplicate], track, 'removed', queued, 'remove')).toBeUndefined();
  });

  it.each([
    { trimStartSeconds: 2 },
    { trimEndSeconds: 4 },
    { outputFormat: 'mp3' as const },
    { savePath: '/elsewhere/Song.mp4' }
  ])('checks %o before matching a source or request', (changes) => {
    const other = { ...queued, exportSettings: { ...queued.exportSettings, ...changes } };
    for (const order of [
      [other, duplicate],
      [duplicate, other]
    ]) {
      expect(matchingQueueItem(order, track, undefined, queued, 'remove')).toBe(duplicate);
    }
  });

  it('matches individual playlist entries using the playlist folder, name and reset trim', () => {
    const request = {
      settings: { ...settings, fileNameTemplate: '{index} - {title}' },
      exportSettings: {
        ...queued.exportSettings,
        savePath: '/custom/Playlist.mp4',
        trimStartSeconds: 10
      }
    };
    const row = { ...queued, requestedOutputPath: '/custom/01 - Song.mp4' };
    expect(matchingPlaylistTrack([duplicate, row], playlist, 0, request)).toBe(row);
    expect(
      matchingPlaylistTrack([row, { ...row, id: 'copy' }], playlist, 0, request)
    ).toBeUndefined();
    expect(matchingPlaylistTrack([row], playlist, 2, request)).toBeUndefined();
  });
});

describe('playlist queue', () => {
  const addPlaylist = vi.fn<ReturnType<typeof useQueueStore.getState>['addPlaylist']>();
  const start = vi.fn(async () => {});
  const resume = vi.fn(async () => {});

  beforeEach(() => {
    useSettingsStore.setState({ settings });
    useHistoryStore.setState({ flushExportSettingsSaves: vi.fn(async () => true) });
    useQueueStore.setState({
      items: [queued],
      paused: false,
      addPlaylist,
      start,
      resume,
      flushExportSettingsSaves: vi.fn(async () => true)
    });
  });

  afterEach(() => {
    usePlaylistQueue.setState(usePlaylistQueue.getInitialState(), true);
    useQueueStore.setState(useQueueStore.getInitialState(), true);
    useHistoryStore.setState(useHistoryStore.getInitialState(), true);
    useSettingsStore.setState(useSettingsStore.getInitialState(), true);
    vi.clearAllMocks();
  });

  it('waits for confirmation and leaves the queue untouched on cancel', () => {
    usePlaylistQueue.getState().request(playlist, DEFAULT_EXPORT_SETTINGS, true);
    expect(usePlaylistQueue.getState().review).toMatchObject({
      available: 2,
      duplicates: 1,
      unavailable: 1
    });
    expect(useQueueStore.getState().flushExportSettingsSaves).not.toHaveBeenCalled();
    expect(addPlaylist).not.toHaveBeenCalled();

    usePlaylistQueue.getState().dismiss();
    expect(usePlaylistQueue.getState().review).toBeNull();
    expect(useQueueStore.getState().items).toEqual([queued]);
    expect(addPlaylist).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it('does not prompt for retained completed items when adding a playlist track', async () => {
    useQueueStore.setState({ items: [{ ...queued, status: 'completed' }] });
    addPlaylist.mockResolvedValueOnce({ added: 1, skipped: 0 });
    usePlaylistQueue.getState().request(playlist, DEFAULT_EXPORT_SETTINGS, false, 0);
    await vi.waitFor(() => expect(usePlaylistQueue.getState().busy).toBe(false));
    expect(usePlaylistQueue.getState().review).toBeNull();
    expect(addPlaylist).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ indices: [0], includeDuplicates: false })
    );
  });

  it.each(['history', 'queue'])(
    'stops playlist submission on a rejected %s edit',
    async (source) => {
      const failure = {
        flushExportSettingsSaves: async (): Promise<boolean> => false,
        error: 'Save failed.'
      };
      if (source === 'history') useHistoryStore.setState(failure);
      else useQueueStore.setState(failure);
      usePlaylistQueue.getState().request(playlist, DEFAULT_EXPORT_SETTINGS, true);
      const review = usePlaylistQueue.getState().review;
      assert.isNotNull(review);
      await usePlaylistQueue.getState().submit(review, true);
      expect(usePlaylistQueue.getState()).toMatchObject({ busy: false, error: failure.error });
      expect(addPlaylist).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
    }
  );

  it.each([
    { includeDuplicates: false, added: 1, skipped: 2 },
    { includeDuplicates: true, added: 2, skipped: 1 }
  ])(
    'submits the reviewed playlist with includeDuplicates=$includeDuplicates',
    async ({ includeDuplicates, added, skipped }) => {
      addPlaylist.mockResolvedValueOnce({ added, skipped });
      usePlaylistQueue.getState().request(playlist, DEFAULT_EXPORT_SETTINGS);
      const review = usePlaylistQueue.getState().review;
      assert.isNotNull(review);
      await usePlaylistQueue.getState().submit(review, includeDuplicates);

      expect(addPlaylist).toHaveBeenCalledExactlyOnceWith({
        metadata: playlist,
        indices: [0, 1, 2],
        exportSettings: DEFAULT_EXPORT_SETTINGS,
        settings,
        includeDuplicates
      });
      expect(usePlaylistQueue.getState()).toMatchObject({
        busy: false,
        review: null,
        result: { added, skipped }
      });
      expect(start).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
    }
  );

  it('re-adds just the requested item without a second prompt', async () => {
    addPlaylist.mockResolvedValueOnce({ added: 1, skipped: 0 });
    usePlaylistQueue.getState().request(playlist, DEFAULT_EXPORT_SETTINGS, false, 0, true);
    await vi.waitFor(() => expect(usePlaylistQueue.getState().busy).toBe(false));
    expect(usePlaylistQueue.getState().review).toBeNull();
    expect(addPlaylist).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ indices: [0], includeDuplicates: true })
    );
  });

  it.each([
    { index: 0, starts: 1, reason: 'already waiting' },
    { index: 2, starts: 0, reason: 'unavailable' }
  ])('handles a skipped track that is $reason when downloading', async ({ index, starts }) => {
    addPlaylist.mockResolvedValueOnce({ added: 0, skipped: 1 });
    usePlaylistQueue.getState().request(playlist, DEFAULT_EXPORT_SETTINGS, true, index);
    const review = usePlaylistQueue.getState().review;
    assert.isNotNull(review);
    await usePlaylistQueue.getState().submit(review, false);
    expect(start).toHaveBeenCalledTimes(starts);
    expect(resume).not.toHaveBeenCalled();
  });

  it.each([
    { outputFormat: 'mp3' as const },
    { savePath: '/other/Playlist.mp4' },
    { videoBitrate: 12 }
  ])('does not start a skipped playlist track with a different export %o', async (change) => {
    addPlaylist.mockResolvedValueOnce({ added: 0, skipped: 1 });
    usePlaylistQueue
      .getState()
      .request(playlist, { ...DEFAULT_EXPORT_SETTINGS, ...change }, true, 0);
    const review = usePlaylistQueue.getState().review;
    assert.isNotNull(review);
    await usePlaylistQueue.getState().submit(review, false);
    expect(start).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });

  it('matches a skipped track using its own playlist index and generated filename', async () => {
    useSettingsStore.setState({ settings: { ...settings, fileNameTemplate: '{index} - {title}' } });
    useQueueStore.setState({
      items: [{ ...queued, requestedOutputPath: '/music/01 - Song.mp4', status: 'paused' }]
    });
    addPlaylist.mockResolvedValueOnce({ added: 0, skipped: 1 });
    usePlaylistQueue
      .getState()
      .request(playlist, { ...DEFAULT_EXPORT_SETTINGS, savePath: '/music/Playlist.mp4' }, true, 0);
    const review = usePlaylistQueue.getState().review;
    assert.isNotNull(review);
    await usePlaylistQueue.getState().submit(review, false);
    expect(start).toHaveBeenCalledOnce();
  });

  it.each([
    { paused: false, activeItemId: undefined, starts: 1, resumes: 0 },
    { paused: true, activeItemId: undefined, starts: 0, resumes: 1 },
    { paused: false, activeItemId: queued.id, starts: 0, resumes: 0 }
  ])(
    'handles download after adding a track with paused=$paused and activeItemId=$activeItemId',
    async ({ paused, activeItemId, starts, resumes }) => {
      useQueueStore.setState({ paused, activeItemId });
      addPlaylist.mockResolvedValueOnce({ added: 1, skipped: 0 });
      usePlaylistQueue.getState().request(playlist, DEFAULT_EXPORT_SETTINGS, true, 1);
      await vi.waitFor(() => expect(usePlaylistQueue.getState().busy).toBe(false));
      expect(addPlaylist).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ indices: [1], includeDuplicates: false })
      );
      expect(start).toHaveBeenCalledTimes(starts);
      expect(resume).toHaveBeenCalledTimes(resumes);
    }
  );
});
