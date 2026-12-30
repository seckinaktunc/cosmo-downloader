import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '@shared/defaults';
import { useUiStore } from '@renderer/stores/uiStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import { retryHistoryLink } from '@renderer/hooks/useMediaLink';
import { getMetadataAutoFetchKey } from '@renderer/lib/metadataAutoFetch';

describe('switching previews from search', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useUiStore.setState(useUiStore.getInitialState(), true);
    useVideoStore.setState(useVideoStore.getInitialState(), true);
  });

  it.each([true, false])(
    'retries the selected failed URL with current settings (success: %s)',
    async (success) => {
      const url = 'https://example.test/retry';
      const settings = createDefaultSettings('/downloads');
      settings.cookiesBrowser = 'none';
      const result = success
        ? { ok: true, data: { title: 'Recovered', url, requestId: 'new' } }
        : { ok: false, error: { code: 'PROCESS_FAILED', message: 'Still unavailable' } };
      const fetchMetadata = vi.fn(async () => ({ result }));
      vi.stubGlobal('window', { cosmo: { video: { fetchMetadata } } });
      useVideoStore.getState().setUrl('https://example.test/unrelated');
      useUiStore.getState().setActiveExportTarget({ type: 'history', entryId: 'failed' });
      await retryHistoryLink(url, settings);
      expect(fetchMetadata).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ url, settings, forceRefresh: true })
      );
      expect(useVideoStore.getState()).toMatchObject({
        url,
        stage: success ? 'ready' : 'failed',
        fetchKey: getMetadataAutoFetchKey(url, settings),
        activeRequestId: undefined
      });
      expect(useUiStore.getState().activeExportTarget).toEqual(
        success ? { type: 'preview' } : null
      );
      useVideoStore.getState().clear();
      expect(useVideoStore.getState().fetchKey).toBeUndefined();
    }
  );

  it('keeps the ready preview associated with its actual fetch log after recording history', async () => {
    const url = 'https://example.test/media';
    const logPath = '/logs/earlier-prefetch.log';
    const recordFetch = vi.fn(async () => ({ ok: true, data: null }));
    vi.stubGlobal('window', {
      cosmo: {
        video: {
          fetchMetadata: async ({ requestId }: { requestId: string }) => ({
            result: { ok: true, data: { title: 'Preview', url, requestId } },
            logPath
          })
        },
        history: { recordFetch }
      }
    });
    const video = useVideoStore.getState();
    video.setUrl(url);
    await video.fetchMetadata(createDefaultSettings('/downloads'));
    const current = useVideoStore.getState();
    expect(current.metadata?.fetchLogPath).toBe(logPath);
    expect(recordFetch).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: current.metadata, logPath })
    );
    video.clear();
    expect(useVideoStore.getState().metadata).toBeNull();
  });

  it.each([true, false])(
    'discards a late history write after selecting a saved item (fetch succeeded: %s)',
    async (success) => {
      const writing = Promise.withResolvers<void>();
      const saved = Promise.withResolvers<void>();
      const url = 'https://example.com/first';
      const result = success
        ? { ok: true, data: { title: 'First', url, duration: 120 } }
        : { ok: false, error: { code: 'PROCESS_FAILED', message: 'Unavailable' } };
      vi.stubGlobal('window', {
        cosmo: {
          video: {
            fetchMetadata: async () => ({ result, logPath: 'test.log' }),
            cancelMetadata: vi.fn()
          },
          history: {
            recordFetch: async () => {
              writing.resolve();
              await saved.promise;
              return { ok: true, data: null };
            }
          }
        }
      });
      const video = useVideoStore.getState();
      video.setUrl(url);
      const pending = video.fetchMetadata(createDefaultSettings('/downloads'));
      await writing.promise;
      video.clear();
      const selected = { type: 'history' as const, entryId: 'saved' };
      useUiStore.getState().setActiveExportTarget(selected);
      saved.resolve();
      await pending;
      expect(useVideoStore.getState()).toMatchObject({
        stage: 'idle',
        metadata: null,
        error: undefined,
        url: ''
      });
      expect(useUiStore.getState().activeExportTarget).toEqual(selected);
    }
  );
});
