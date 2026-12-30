import { describe, expect, it } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { videoPresets } from '@shared/exportPresets';
import { buildFfmpegTranscodeArgs } from '@main/services/downloadArguments';
import type { DownloadStartRequest, ExportSettings } from '@shared/types';
import type { MediaProbeResult } from '@main/services/mediaProbe';
import {
  assertPresetLimits,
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
  const preset = videoPresets.find((entry) => entry.id === 'small-shareable')!;

  it('prefers a fitting source, retains the cap even when only a larger source exists and leaves manual filters strict', () => {
    const req = request(preset.settings);
    const selector = (): string =>
      createDownloadPlan(req.metadata, req.exportSettings).formatSelector;
    expect(selector()).toContain('bestvideo[height=1080]+bestaudio');
    expect(selector()).toMatch(/\/bestvideo\+bestaudio\/best\/bestvideo$/);
    req.metadata.formats.push({ id: 'fit', extension: 'mp4', height: 480, fps: 30 });
    expect(selector()).toContain('bestvideo[height=480][fps=30]+bestaudio');
    req.exportSettings.resolution = 480;
    expect(selector()).not.toContain('/bestvideo+bestaudio');
  });

  it('uses the probed display height and FPS for the preset, applying filters before hardware upload', () => {
    const req = request(preset.settings);
    const media = probe();
    const video = media.streams[0];
    Object.assign(video, {
      width: 1280,
      height: 720,
      avg_frame_rate: '30000/1001',
      side_data_list: [{ rotation: -90 }]
    });
    const plan = (): ReturnType<typeof planProcessing> =>
      planProcessing(req, 'source.mp4', media, false);
    expect(plan()).toMatchObject({ scaleHeight: 720, limitFrameRate: undefined });
    expect(() => assertPresetLimits(req.exportSettings, media)).toThrow(/preset/);
    video.avg_frame_rate = '60000/1001';
    const args = buildFfmpegTranscodeArgs(req, 'source.mp4', 'export.mp4', null, 'vaapi', plan());
    const filter = args[args.indexOf('-vf') + 1];
    expect(filter).toMatch(/^scale=.*720.*fps=.*30.*format=nv12,hwupload$/);
    expect(args).not.toContain('-r');
    expect(args).toContain('-xerror');
    video.side_data_list = [];
    expect(plan()).toMatchObject({ scaleHeight: undefined, limitFrameRate: 30 });
    expect(() => assertPresetLimits(req.exportSettings, media)).toThrow(/preset/);
    video.avg_frame_rate = '24/1';
    expect(plan()).toMatchObject({ scaleHeight: undefined, limitFrameRate: undefined });
    expect(() => assertPresetLimits(req.exportSettings, media)).not.toThrow();
  });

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

  it('requires a matching document type when the demuxer accepts both WebM and Matroska', () => {
    const ambiguity = probe('vp9', 'opus', 'matroska,webm');
    expect(matchesContainer('source.webm', ambiguity, 'webm')).toBe(false);
    for (const matroskaDocType of ['matroska', 'webm'] as const) {
      const detected = { ...ambiguity, matroskaDocType };
      expect(matchesContainer('source.webm', detected, 'webm')).toBe(matroskaDocType === 'webm');
      expect(matchesContainer('source.mkv', detected, 'mkv')).toBe(matroskaDocType === 'matroska');
    }
  });

  it.each(['vp9', 'av1'] as const)(
    'does not fabricate requested audio for a silent %s source',
    (videoCodec) => {
      for (const audioCodec of ['opus', 'vorbis'] as const) {
        const req = request({ outputFormat: 'webm', videoCodec, audioCodec });
        req.metadata.audioCodecs = [];
        expect(() => assertRequiredStreams(req, probe(videoCodec, ''))).toThrow(/audio stream/);
      }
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
