import { describe, expect, it } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadStartRequest, ExportSettings } from '@shared/types';
import type { MediaProbeResult } from '@main/services/mediaProbe';
import {
  assertRequiredStreams,
  createDownloadPlan,
  matchesContainer,
  planProcessing
} from '@main/services/formatPlanner';

function request(exportSettings: Partial<ExportSettings> = {}): DownloadStartRequest {
  return {
    metadata: {
      requestId: 'id',
      url: 'https://example.test/video',
      title: 'Media',
      duration: 8,
      containers: ['mp4', 'webm'],
      videoCodecs: ['h264', 'vp9'],
      audioCodecs: ['aac', 'opus'],
      fpsOptions: [60],
      formats: [
        {
          id: 'v',
          extension: 'mp4',
          height: 1080,
          videoCodec: 'avc1',
          audioCodec: 'none',
          fps: 60
        },
        { id: 'a', extension: 'm4a', videoCodec: 'none', audioCodec: 'mp4a' }
      ]
    },
    settings: createDefaultSettings('/downloads'),
    exportSettings: { ...DEFAULT_EXPORT_SETTINGS, ...exportSettings }
  };
}

function probe(video = 'h264', audio = 'aac', container = 'mov,mp4'): MediaProbeResult {
  return {
    streams: [
      { codec_type: 'video', codec_name: video },
      { codec_type: 'audio', codec_name: audio }
    ].filter((s) => s.codec_name),
    format: { format_name: container }
  };
}

describe('download selection', () => {
  it('allows a compatible intermediate for ambiguous stream selections', () => {
    const req = request({ resolution: 1080 });
    expect(createDownloadPlan(req.metadata, req.exportSettings)).toMatchObject({
      formatSelector: 'bestvideo[height=1080]+bestaudio/best[height=1080]/bestvideo[height=1080]',
      ytdlpMergeFormat: 'mp4/mkv'
    });
  });

  it('allows a silent video source with automatic quality', () => {
    const req = request();
    req.metadata.formats = req.metadata.formats.slice(0, 1);
    req.metadata.audioCodecs = [];
    expect(createDownloadPlan(req.metadata, req.exportSettings).formatSelector).toBe(
      'bestvideo+bestaudio/best/bestvideo'
    );
    expect(() => assertRequiredStreams(req, probe('h264', ''))).not.toThrow();
  });

  it('selects audio-only without a merge request', () => {
    const req = request({ outputFormat: 'wav' });
    expect(createDownloadPlan(req.metadata, req.exportSettings)).toEqual({
      formatSelector: 'bestaudio/best',
      ytdlpMergeFormat: undefined
    });
  });
});

describe('processing based on downloaded streams', () => {
  it('keeps matching H.264/AAC despite split metadata', () => {
    expect(
      planProcessing(
        request({ videoCodec: 'h264', audioCodec: 'aac' }),
        'source.mp4',
        probe(),
        false
      )
    ).toEqual({
      strategy: 'direct',
      copyVideo: true,
      copyAudio: true
    });
  });

  it.each(['mkv', 'mov'] as const)(
    'remuxes progressive MP4 to %s without re-encoding',
    (outputFormat) => {
      expect(planProcessing(request({ outputFormat }), 'source.mp4', probe(), false)).toEqual({
        strategy: 'remux',
        copyVideo: true,
        copyAudio: true
      });
    }
  );

  it('overrules a misleading filename using the detected format and major brand', () => {
    expect(matchesContainer('source.mkv', probe(), 'mkv')).toBe(false);
    const qt = { ...probe(), format: { format_name: 'mov,mp4', tags: { major_brand: 'qt  ' } } };
    expect(matchesContainer('source.mp4', qt, 'mp4')).toBe(false);
    expect(matchesContainer('source.mov', qt, 'mov')).toBe(true);
  });

  it.each([
    { videoCodec: 'h265' },
    { videoBitrate: 8 },
    { frameRate: 25 },
    { outputFormat: 'mov', videoCodec: 'prores' }
  ] as const)('copies only audio when video changes %j', (update) => {
    expect(planProcessing(request(update), 'source.mp4', probe(), false)).toEqual({
      strategy: 'transcode',
      copyVideo: false,
      copyAudio: true
    });
  });

  it.each([{ audioCodec: 'mp3' }, { audioBitrate: 128 }] as const)(
    'copies only video when audio changes %j',
    (update) => {
      expect(planProcessing(request(update), 'source.mp4', probe(), false)).toEqual({
        strategy: 'transcode',
        copyVideo: true,
        copyAudio: false
      });
    }
  );

  it('does not re-encode valid ProRes MOV video', () => {
    expect(
      planProcessing(
        request({ outputFormat: 'mov', videoCodec: 'prores' }),
        'source.mov',
        probe('prores'),
        false
      ).strategy
    ).toBe('direct');
  });

  it.each(['mp4', 'mov'] as const)(
    'converts incompatible streams even with automatic codecs for %s',
    (outputFormat) => {
      expect(
        planProcessing(
          request({ outputFormat }),
          'source.webm',
          probe('vp9', 'opus', 'matroska,webm'),
          false
        )
      ).toEqual({
        strategy: 'transcode',
        copyVideo: false,
        copyAudio: false
      });
    }
  );

  it('preserves VP9 but converts incompatible audio for WebM', () => {
    expect(
      planProcessing(
        request({ outputFormat: 'webm' }),
        'source.mkv',
        probe('vp9', 'aac', 'matroska,webm'),
        false
      )
    ).toEqual({
      strategy: 'transcode',
      copyVideo: true,
      copyAudio: false
    });
  });

  it('converts both streams for accurate non-keyframe trims', () => {
    expect(planProcessing(request(), 'source.mp4', probe(), true)).toEqual({
      strategy: 'transcode',
      copyVideo: false,
      copyAudio: false
    });
  });

  it('requires both expected streams, allowing intentionally silent sources and audio exports', () => {
    const silent = probe('h264', '');
    const audio = probe('', 'aac');
    expect(() => assertRequiredStreams(request(), silent)).toThrow(/audio stream/);
    expect(() => assertRequiredStreams(request(), audio)).toThrow(/video stream/);
    expect(() => assertRequiredStreams(request({ outputFormat: 'mp3' }), audio)).not.toThrow();
    const req = request();
    req.metadata.audioCodecs = ['none'];
    expect(() => assertRequiredStreams(req, silent)).not.toThrow();
    expect(() => assertRequiredStreams(req, silent, probe())).toThrow(/audio stream/);
  });
});
