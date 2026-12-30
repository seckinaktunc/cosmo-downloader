import { expect, it, vi } from 'vitest';
import { savedMetadata, savedSettings } from '@main/services/savedMedia';
import { mergeExportSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
vi.mock('electron', () => ({ app: {} }));
it('rejects unusable records and normalizes malformed optional fields', () => {
  expect(savedMetadata({}, 'bad')).toBeNull();
  expect(savedMetadata({ url: 'file:///some/file' }, 'bad')).toBeNull();
  expect(
    savedMetadata(
      {
        url: 'https://example.com/',
        title: {},
        fpsOptions: ['30', -1, 30],
        formats: [null, {}, 1],
        scrubPreview: { fragments: [] }
      },
      'x'
    )
  ).toEqual({
    requestId: 'x',
    title: 'https://example.com/',
    url: 'https://example.com/',
    fpsOptions: [30],
    containers: [],
    audioCodecs: [],
    videoCodecs: [],
    formats: []
  });
  expect(savedSettings({ cookiesBrowser: 'invalid' }).cookiesBrowser).toBe('none');
  expect(
    mergeExportSettings({ audioCodec: {}, outputFormat: 'unknown', resolution: -250, frameRate: 0 })
  ).toEqual(DEFAULT_EXPORT_SETTINGS);
});
