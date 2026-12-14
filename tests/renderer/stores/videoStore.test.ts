import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '@shared/defaults';
import { useUiStore } from '@renderer/stores/uiStore';
import { useVideoStore } from '@renderer/stores/videoStore';

describe('switching previews from search', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useUiStore.setState(useUiStore.getInitialState(), true);
    useVideoStore.setState(useVideoStore.getInitialState(), true);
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
