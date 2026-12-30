import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { requestRules } from '@main/ipc/requestValidation';
import { parseMetadata } from '@main/services/videoMetadataService';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { IPC_CHANNELS } from '@shared/ipc';
import { classifyVideoUrl } from '@shared/url';

describe('parseMetadata', () => {
  it('keeps valid streams and preview fragments when a provider returns partial metadata', () => {
    const image = 'https://example.com/tile.jpg';
    const metadata = parseMetadata('request', 'https://example.com/video', {
      title: 'Video',
      formats: [
        null,
        'unknown',
        { format_id: 'a', ext: 'mp4', fps: -1, height: 720 },
        { format_id: 'b', ext: 'webm', fps: 25, height: 1080 },
        {
          protocol: 'mhtml',
          width: 128,
          height: 72,
          rows: 1,
          columns: 2,
          fps: 0.25,
          fragments: [null, { url: image, duration: 8 }]
        }
      ]
    });
    expect(metadata.formats).toHaveLength(3);
    expect(metadata.formats[0]).toMatchObject({ id: 'a', height: 720, fps: undefined });
    expect(metadata.fpsOptions).toEqual([25]);
    expect(metadata.scrubPreview?.fragments).toEqual([
      { url: image, frameCount: 2, durationSeconds: 8 }
    ]);
  });

  it('falls back to the submitted URL for invalid provider links and keeps the job usable', () => {
    const url = 'https://example.com/video';
    const settings = createDefaultSettings(resolve('fake-downloads'));
    for (const webpage_url of [
      '/watch',
      'https://user@example.com/clip',
      'https://example.com/' + 'a'.repeat(4096),
      'https://example.com/' + '例'.repeat(500)
    ]) {
      const metadata = parseMetadata('request', url, {
        webpage_url,
        title: 'Video',
        formats: [null, { format_id: 'a', ext: 'mp4', fps: -1 }]
      });
      expect(metadata.webpageUrl).toBeUndefined();
      expect(metadata.url).toBe(url);
      const job = { settings, metadata, exportSettings: DEFAULT_EXPORT_SETTINGS };
      expect(requestRules[IPC_CHANNELS.queue.add](job)).toBe(true);
      expect(requestRules[IPC_CHANNELS.history.recordFetch]({ ...job, status: 'fetched' })).toBe(
        true
      );
    }
  });

  it('keeps playlist order, repeats and missing entries without storing stream data', () => {
    const track = {
      id: 'abcdefghijk',
      title: 'First',
      duration: 253,
      channel: 'Uploader',
      thumbnails: [
        { url: 'https://example.com/tiny.jpg', width: 90 },
        { url: 'https://example.com/card.jpg', width: 320 }
      ],
      formats: [{ url: 'https://example.com/signed-stream' }]
    };
    const metadata = parseMetadata('request', 'https://www.youtube.com/playlist?list=example', {
      _type: 'playlist',
      title: 'My list',
      extractor_key: 'YoutubeTab',
      channel: 'Owner',
      entries: [
        track,
        null,
        { id: '12345678901', title: '[Deleted video]' },
        { url: 'file:///private', title: 'Invalid' },
        { url: 'https://example.com/two', availability: 'private' },
        track
      ]
    });
    expect(metadata).toMatchObject({
      title: 'My list',
      platform: 'YouTube',
      uploader: 'Owner',
      thumbnail: 'https://example.com/card.jpg',
      formats: []
    });
    const entries = metadata.playlist!.entries;
    expect(entries).toHaveLength(6);
    expect(new Set(entries.map((item) => item.id)).size).toBe(6);
    expect(entries[0]).toMatchObject({
      title: 'First',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      duration: 253,
      uploader: 'Uploader',
      thumbnail: 'https://example.com/card.jpg'
    });
    expect(entries.slice(1, 5).every((item) => item.unavailable)).toBe(true);
    expect(entries[5].url).toEqual(entries[0].url);
    expect(JSON.stringify(metadata)).not.toContain('signed-stream');
  });

  it('prefers public links over API URLs and accepts other yt-dlp collections', () => {
    const permalink = 'https://soundcloud.com/person/one';
    const metadata = parseMetadata('request', 'https://soundcloud.com/person/sets/list', {
      extractor_key: 'SoundcloudSet',
      thumbnail: 'https://example.com/artwork',
      entries: [
        { webpage_url: permalink, url: 'https://api.soundcloud.com/tracks/1', artist: 'Artist' }
      ]
    });
    expect(metadata.playlist?.entries[0]).toMatchObject({ url: permalink, uploader: 'Artist' });
    expect(metadata.thumbnail).toBe('https://example.com/artwork');
    const entries = Array.from({ length: 1200 }, (_, index) => ({
      url: `https://example.org/clip/${index}`
    }));
    expect(
      parseMetadata('request', 'https://example.org/collection', { entries }).playlist?.entries
    ).toHaveLength(1200);
  });

  it('identifies dedicated playlists and leaves mixed links on the single item', () => {
    for (const url of [
      'https://youtube.com/playlist?list=xyz',
      'https://music.youtube.com/playlist?list=xyz',
      'https://youtube.com/watch?list=xyz',
      'https://youtube.com/embed/videoseries?list=xyz',
      'https://soundcloud.com/artist/sets/list',
      'https://www.dailymotion.com/playlist/favorites'
    ])
      expect(classifyVideoUrl(url)).toBe('playlist');
    for (const url of [
      'https://youtube.com/watch?v=abcdefghijk&list=xyz',
      'https://youtu.be/abcdefghijk?list=xyz',
      'https://soundcloud.com/artist/song?in=artist/sets/list',
      'https://www.dailymotion.com/video/one?playlist=xyz'
    ])
      expect(classifyVideoUrl(url)).toBe('single');
  });

  it('does not reopen the parent page when yt-dlp gives each HTML5 item the same webpage URL', () => {
    const url = 'https://example.org/collection';
    const videos = ['https://example.org/one.mp4', 'https://example.org/two.mp4'];
    const metadata = parseMetadata('request', url, {
      _type: 'playlist',
      webpage_url: url,
      entries: videos.map((video) => ({ webpage_url: url, url: video }))
    });
    expect(metadata.playlist?.entries.map((entry) => entry.url)).toEqual(videos);
  });

  it('reads high resolution and fractional frame rates from direct video links', () => {
    const metadata = parseMetadata('request', 'https://example.com/video.mp4', {
      ext: 'mp4',
      height: 4320,
      fps: 119.88
    });
    expect(metadata.maxResolution).toBe(4320);
    expect(metadata.fpsOptions).toEqual([119.88]);
    expect(metadata.formats[0]).toMatchObject({ height: 4320, fps: 119.88 });
  });

  it('prefers uploader URL metadata for owner profile links', () => {
    const metadata = parseMetadata('request', 'https://example.com/video', {
      title: 'Video',
      uploader: 'Owner',
      uploader_url: 'https://example.com/@owner',
      channel_url: 'https://example.com/channel/owner',
      formats: []
    });

    expect(metadata.uploaderUrl).toBe('https://example.com/@owner');
  });

  it('falls back to channel URL when uploader URL is unavailable', () => {
    const metadata = parseMetadata('request', 'https://example.com/video', {
      title: 'Video',
      channel: 'Channel',
      channel_url: 'https://example.com/channel/owner',
      formats: []
    });

    expect(metadata.uploaderUrl).toBe('https://example.com/channel/owner');
  });
});
