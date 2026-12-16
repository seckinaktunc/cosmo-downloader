import { describe, expect, it } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadHistoryEntry, VideoMetadata } from '@shared/types';
import { estimateFileSize, mediaTimestamp } from '@renderer/v2/lib/mediaDetails';

const metadata: VideoMetadata = {
  requestId: 'sample',
  title: 'Sample',
  url: 'https://example.org/sample',
  duration: 100,
  fetchedAt: '2026-01-01T12:00:00Z',
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  fpsOptions: [],
  formats: [
    { id: 'hd', extension: 'mp4', height: 1080, audioCodec: 'none', filesize: 20000000 },
    { id: 'sd', extension: 'mp4', height: 720, audioCodec: 'aac', filesize: 8000000 },
    { id: 'audio', extension: 'm4a', videoCodec: 'none', filesizeApprox: 2000000 }
  ]
};

describe('media details', () => {
  it('uses completion time for downloads and preserves fetch time across later edits', () => {
    const entry: DownloadHistoryEntry = {
      id: '1',
      metadata,
      settings: createDefaultSettings('/downloads'),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      status: 'fetched',
      createdAt: '2026-01-02T12:00:00Z',
      updatedAt: '2026-01-03T12:00:00Z'
    };
    expect(mediaTimestamp(entry)).toBe(metadata.fetchedAt);
    expect(mediaTimestamp({ ...entry, status: 'completed' })).toBe(entry.updatedAt);
    expect(mediaTimestamp({ ...entry, metadata: { ...metadata, fetchedAt: undefined } })).toBe(
      entry.createdAt
    );
  });

  it('counts separate audio once and respects the requested resolution and trim range', () => {
    expect(estimateFileSize(metadata, DEFAULT_EXPORT_SETTINGS)).toBe(22000000);
    expect(
      estimateFileSize(metadata, {
        ...DEFAULT_EXPORT_SETTINGS,
        resolution: 720,
        trimStartSeconds: 20,
        trimEndSeconds: 70
      })
    ).toBe(4000000);
  });

  it('uses export bitrates for audio and video when specified', () => {
    const settings = { ...DEFAULT_EXPORT_SETTINGS, videoBitrate: 2, audioBitrate: 192 };
    expect(estimateFileSize(metadata, settings)).toBe(27400000);
    expect(estimateFileSize(metadata, { ...settings, outputFormat: 'mp3' })).toBe(2400000);
  });

  it('leaves the size unknown for missing data or a WAV with unknown audio parameters', () => {
    expect(estimateFileSize({ ...metadata, formats: [] }, DEFAULT_EXPORT_SETTINGS)).toBeUndefined();
    expect(
      estimateFileSize(metadata, { ...DEFAULT_EXPORT_SETTINGS, outputFormat: 'wav' })
    ).toBeUndefined();
  });
});
