import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSearchStore } from '@renderer/stores/searchStore';
import { DEFAULT_SEARCH_SETTINGS, type LocalSearchResults, type SearchPage } from '@shared/search';
import type { IpcResult } from '@shared/types';
import type { CosmoApi } from '../../../src/preload';

function ok<T>(data: T): IpcResult<T> {
  return { ok: true, data };
}

function page(...ids: string[]): SearchPage {
  return {
    items: ids.map((id) => ({ id, title: id, url: `https://example.org/${id}` })),
    hasMore: true
  };
}

const local: LocalSearchResults = {
  queue: { items: [], hasMore: false },
  history: { items: [], hasMore: false },
  queued: [],
  downloaded: []
};

type SearchApi = CosmoApi['search'];
const api = {
  online: vi.fn<SearchApi['online']>(),
  local: vi.fn<SearchApi['local']>(),
  cancel: vi.fn<SearchApi['cancel']>(),
  getSettings: vi.fn<SearchApi['getSettings']>(),
  saveSettings: vi.fn<SearchApi['saveSettings']>()
};

const state = useSearchStore.getState;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { cosmo: { search: api } });
  api.online.mockResolvedValue(ok(page('video')));
  api.local.mockResolvedValue(ok(local));
  api.cancel.mockResolvedValue(ok(null));
  api.saveSettings.mockResolvedValue(ok(null));
  api.getSettings.mockResolvedValue(ok(DEFAULT_SEARCH_SETTINGS));
});

afterEach(() => {
  state().edit(null);
  useSearchStore.setState(useSearchStore.getInitialState(), true);
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('search', () => {
  it('keeps the globe until a platform is chosen, including an explicit YouTube choice', async () => {
    await state().load();
    state().toggle('includeQueue');
    state().edit('piano');
    state().submit();
    expect(state().settings.provider).toBeNull();
    expect(api.online.mock.lastCall?.[0].provider).toBe('youtube');
    expect(state().settings.recent).toEqual([{ provider: 'youtube', query: 'piano' }]);
    state().selectProvider('youtube');
    expect(api.saveSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ provider: 'youtube', includeQueue: false })
    );
  });

  it('waits 600 ms after the last edit and only records confirmed queries', async () => {
    state().edit('pl');
    await vi.advanceTimersByTimeAsync(700);
    expect(api.local).not.toHaveBeenCalled();
    state().edit('pla');
    await vi.advanceTimersByTimeAsync(500);
    state().edit('play ');
    await vi.advanceTimersByTimeAsync(599);
    expect(api.online).not.toHaveBeenCalled();
    expect(api.local).toHaveBeenLastCalledWith({
      query: 'play',
      queueLimit: 3,
      historyLimit: 3,
      urls: []
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(api.online).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ provider: 'youtube', query: 'play', offset: 0 })
    );
    expect(api.saveSettings).not.toHaveBeenCalled();
    state().remember();
    expect(state().settings.recent).toEqual([{ provider: 'youtube', query: 'play' }]);
  });

  it('submits short words immediately and avoids duplicate requests when pressing Enter', async () => {
    state().edit('U2');
    state().submit();
    expect(api.online).toHaveBeenCalledTimes(1);
    state().edit('music');
    state().submit();
    state().submit();
    await vi.advanceTimersByTimeAsync(700);
    expect(api.online).toHaveBeenCalledTimes(2);
    expect(state().settings.recent.map((item) => item.query)).toEqual(['music', 'U2']);
  });

  it('never sends links, incomplete links or unbounded input for keyword search', async () => {
    for (const text of [
      'https://youtube.com/watch?v=abc123DEF45',
      'vimeo.com/123',
      'https://',
      '@sc',
      'a'.repeat(513)
    ]) {
      state().edit(text);
      state().submit();
      await vi.advanceTimersByTimeAsync(700);
    }
    expect(api.online).not.toHaveBeenCalled();
    expect(api.local).not.toHaveBeenCalled();
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  it('keeps local matches visible between edits and replaces them only with the latest result', async () => {
    const match: LocalSearchResults = {
      ...local,
      history: {
        items: [
          {
            id: '1',
            title: 'Piano',
            url: 'https://example.org/1',
            source: 'history',
            status: 'completed'
          }
        ],
        hasMore: false
      }
    };
    const previous = Promise.withResolvers<IpcResult<LocalSearchResults>>();
    const latest = Promise.withResolvers<IpcResult<LocalSearchResults>>();
    api.local
      .mockResolvedValueOnce(ok(match))
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(latest.promise);
    state().edit('pia');
    await vi.advanceTimersByTimeAsync(0);
    state().edit('pian');
    expect(state().local).toBe(match);
    state().edit('piano');
    previous.resolve(ok(local));
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toMatchObject({ query: 'piano', localQuery: 'pia', local: match });
    latest.resolve(ok(match));
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toMatchObject({ localQuery: 'piano', local: match });
    state().edit('pianoz');
    await vi.advanceTimersByTimeAsync(0);
    expect(state().local?.history.items).toEqual([]);
    state().edit('pi');
    expect(state().local).toBeNull();
  });

  it('cancels a superseded request and ignores late online and local responses', async () => {
    const first = Promise.withResolvers<IpcResult<SearchPage>>();
    const oldLocal = Promise.withResolvers<IpcResult<LocalSearchResults>>();
    api.online.mockReturnValueOnce(first.promise);
    api.local.mockReturnValueOnce(oldLocal.promise);
    state().edit('old');
    await vi.advanceTimersByTimeAsync(600);
    state().edit('new', 'soundcloud');
    expect(api.cancel).toHaveBeenCalledWith(api.online.mock.calls[0][0].requestId);
    await vi.advanceTimersByTimeAsync(600);
    first.resolve(ok(page('obsolete')));
    oldLocal.resolve(ok({ ...local, queued: ['obsolete'] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(state().online).toEqual(page('video').items);
    expect(state().local).toEqual(local);
    expect(api.online.mock.lastCall?.[0]).toMatchObject({
      query: 'new',
      provider: 'soundcloud',
      offset: 0
    });
  });

  it('dismisses without losing the draft and resumes a cancelled first page on focus', async () => {
    api.online.mockReturnValueOnce(new Promise(() => {}));
    state().edit('piano');
    await vi.advanceTimersByTimeAsync(600);
    state().dismiss();
    expect(api.cancel).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ open: false, loading: false, draft: 'piano' });
    state().focus();
    await vi.advanceTimersByTimeAsync(600);
    expect(state().online).toHaveLength(1);
    state().dismiss();
    state().focus();
    await vi.advanceTimersByTimeAsync(600);
    expect(api.online).toHaveBeenCalledTimes(2);
  });

  it.each(['focus', 'submit'] as const)(
    'refreshes hidden history matches on %s without repeating the online search',
    async (reopen) => {
      const match: LocalSearchResults = {
        ...local,
        history: {
          items: [{ ...page('piano').items[0], source: 'history', status: 'fetched' }],
          hasMore: false
        }
      };
      api.local.mockResolvedValue(ok(match));
      state().edit('piano');
      await vi.advanceTimersByTimeAsync(600);
      expect(state().local).toBe(match);
      state().dismiss();
      api.local.mockClear().mockResolvedValue(ok(local));
      await state().refreshLocal();
      expect(api.local).not.toHaveBeenCalled();
      state()[reopen]();
      expect(state().local).toBeNull();
      await vi.advanceTimersByTimeAsync(600);
      expect(state().local).toBe(local);
      expect(api.online).toHaveBeenCalledTimes(1);
    }
  );

  it('retains results on failure and retries the same page without repeating ids', async () => {
    state().edit('jazz');
    await vi.advanceTimersByTimeAsync(600);
    api.online.mockRejectedValueOnce(new Error('Network unavailable'));
    state().more('online');
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toMatchObject({
      error: true,
      loading: false,
      online: page('video').items,
      local
    });
    api.online.mockResolvedValueOnce(ok({ ...page('video', 'song'), hasMore: false }));
    state().more('online');
    await vi.advanceTimersByTimeAsync(0);
    expect(api.online.mock.calls.map(([request]) => request.offset)).toEqual([0, 5, 5]);
    expect(state()).toMatchObject({
      error: false,
      moreOnline: false,
      online: page('video', 'song').items
    });
  });

  it('paginates local sources independently and keeps badge matching enabled when both are hidden', async () => {
    state().edit('guitar');
    await vi.advanceTimersByTimeAsync(600);
    state().more('history');
    expect(api.local.mock.lastCall?.[0]).toMatchObject({ queueLimit: 3, historyLimit: 6 });
    state().more('queue');
    state().toggle('includeHistory');
    expect(api.local.mock.lastCall?.[0]).toMatchObject({ queueLimit: 6, historyLimit: 0 });
    state().toggle('includeQueue');
    expect(api.local.mock.lastCall?.[0]).toMatchObject({
      queueLimit: 0,
      historyLimit: 0,
      urls: ['https://example.org/video']
    });
    expect(api.online).toHaveBeenCalledTimes(1);
  });

  it('handles a failed save and keeps the latest provider when startup finishes late', async () => {
    const loading = state().load();
    api.saveSettings.mockRejectedValueOnce(new Error('Unable to save'));
    state().selectProvider('youtubeMusic');
    await loading;
    await vi.advanceTimersByTimeAsync(0);
    expect(state().settings.provider).toBe('youtubeMusic');
    expect(state().saveFailed).toBe(true);
    state().toggle('includeHistory');
    await vi.advanceTimersByTimeAsync(0);
    expect(state().saveFailed).toBe(false);
  });

  it('restores preferences, limits recents to ten and deduplicates by provider and query', async () => {
    api.getSettings.mockResolvedValueOnce(
      ok({ ...DEFAULT_SEARCH_SETTINGS, provider: 'soundcloud', includeHistory: false })
    );
    await state().load();
    expect(state().settings).toMatchObject({ provider: 'soundcloud', includeHistory: false });
    for (let i = 0; i < 12; i++) state().submit({ provider: 'youtube', query: `piano ${i}` });
    state().submit({ provider: 'youtubeMusic', query: 'piano 10' });
    state().submit({ provider: 'youtube', query: 'PIANO 10' });
    const recent = state().settings.recent;
    expect(recent).toHaveLength(10);
    expect(recent.slice(0, 3)).toEqual([
      { provider: 'youtube', query: 'PIANO 10' },
      { provider: 'youtubeMusic', query: 'piano 10' },
      { provider: 'youtube', query: 'piano 11' }
    ]);
    expect(state().settings.provider).toBe('youtube');
    state().removeRecent(recent[0]);
    expect(state().settings.recent[0]).toEqual(recent[1]);
    state().removeRecent();
    expect(api.saveSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_SEARCH_SETTINGS,
      provider: 'youtube',
      includeHistory: false
    });
  });
});
