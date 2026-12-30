import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, normalize } from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { AppSettings, DownloadStartRequest, VideoMetadata } from '@shared/types';
import {
  DownloadService,
  buildFfmpegStreamCopyTrimArgs,
  buildFfmpegTranscodeArgs,
  buildYtDlpArgs,
  createFinalDestinationPath,
  getFfmpegTrimRange,
  getYtDlpErrorMessage,
  shouldTranscodeAfterSourceProbe
} from '@main/services/downloadService';
import { createDownloadPlan } from '@main/services/formatPlanner';

vi.mock('electron', () => ({
  app: {
    getPath: () => ''
  },
  dialog: {
    showSaveDialog: vi.fn()
  },
  Notification: {
    isSupported: () => false
  },
  webContents: {
    getAllWebContents: () => []
  }
}));

const { dialog } = await import('electron');

const settings: AppSettings = {
  hardwareAcceleration: false,
  automaticUpdates: true,
  createFolderPerDownload: false,
  defaultDownloadLocation: '/downloads',
  lastDownloadDirectory: '/downloads',
  interfaceLanguage: 'en_US',
  cookiesBrowser: 'none',
  alwaysOnTop: false,
  compactMode: false,
  clipboardPrefetchEnabled: true,
  cacheLimitMb: 50,
  historyLimitItems: 500,
  preferencesSectionsExpanded: {
    general: true,
    metadata: true
  }
};

const metadata: VideoMetadata = {
  requestId: 'request',
  url: 'https://example.com/video',
  title: 'Video',
  duration: 120,
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  fpsOptions: [],
  formats: []
};

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

function createTempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-download-'));
  tempDirs.push(directory);
  return directory;
}

function request(
  update: Partial<DownloadStartRequest['exportSettings']>,
  metadataUpdate: Partial<VideoMetadata> = {}
): DownloadStartRequest {
  return {
    metadata: { ...metadata, ...metadataUpdate },
    settings,
    exportSettings: {
      ...DEFAULT_EXPORT_SETTINGS,
      ...update
    }
  };
}

describe('buildFfmpegTranscodeArgs', () => {
  it.each([
    ['nvenc', 'h265', 'hevc_nvenc'],
    ['amf', 'h264', 'h264_amf'],
    ['qsv', 'av1', 'av1_qsv'],
    ['videotoolbox', 'h265', 'hevc_videotoolbox'],
    ['vaapi', 'h264', 'h264_vaapi'],
    ['nvenc', 'prores', 'prores_ks'],
    ['videotoolbox', 'av1', 'libaom-av1'],
    ['cpu', 'h265', 'libx265']
  ] as const)('maps %s with %s output to %s', (gpuVideoEncoding, videoCodec, encoder) => {
    const args = buildFfmpegTranscodeArgs(
      {
        ...request({ videoCodec }),
        settings: { ...settings, gpuVideoEncoding }
      },
      'input.mkv',
      'output.mp4'
    );
    expect(args[args.indexOf('-c:v') + 1]).toBe(encoder);
    if (gpuVideoEncoding === 'vaapi') {
      expect(args).toContain('format=nv12,hwupload');
      expect(args.indexOf('-vaapi_device')).toBeLessThan(args.indexOf('-i'));
    }
  });

  it('selects an available high frame rate without forcing a frame-rate conversion', () => {
    const highRate = request(
      { resolution: 4320, frameRate: 119.88 },
      {
        formats: [
          { id: 'other', extension: 'webm', height: 4320, fps: 30, videoCodec: 'vp9' },
          { id: 'native', extension: 'mp4', height: 4320, fps: 119.88, videoCodec: 'avc1' }
        ]
      }
    );
    const plan = createDownloadPlan(highRate.metadata, highRate.exportSettings);
    expect(plan.needsFfmpegTranscode).toBe(false);
    expect(plan.formatSelector).toBe(
      'bestvideo[height=4320][fps=119.88]+bestaudio/best[height=4320][fps=119.88]/bestvideo[height=4320][fps=119.88]'
    );
    highRate.exportSettings.videoBitrate = 20;
    const args = buildFfmpegTranscodeArgs(highRate, 'input.mkv', 'output.mp4');
    expect(args).not.toContain('-r');
  });

  it('avoids duplicating frames for a queued target above the source rate', () => {
    const saved = request(
      { resolution: 4320, frameRate: 120 },
      {
        formats: [
          { id: 'lower', extension: 'mp4', height: 1080, fps: 120 },
          { id: 'higher', extension: 'mp4', height: 4320, fps: 30 }
        ]
      }
    );
    const plan = createDownloadPlan(saved.metadata, saved.exportSettings);
    expect(plan.needsFfmpegTranscode).toBe(false);
    expect(plan.formatSelector).not.toContain('[fps=120]');
    expect(buildFfmpegTranscodeArgs(saved, 'input.mkv', 'output.mp4')).not.toContain('-r');
  });

  it('adds video bitrate for video outputs', () => {
    const args = buildFfmpegTranscodeArgs(request({ videoBitrate: 8 }), 'input.mkv', 'output.mp4');

    expect(args).toContain('-b:v');
    expect(args).toContain('8M');
  });

  it('omits video bitrate for audio-only outputs', () => {
    const args = buildFfmpegTranscodeArgs(
      request({ outputFormat: 'mp3', videoBitrate: 8 }),
      'input.mkv',
      'output.mp3'
    );

    expect(args).not.toContain('-b:v');
    expect(args).not.toContain('8M');
  });

  it('adds trim args while preserving transcode export settings', () => {
    const trimmedRequest = request({
      trimStartSeconds: 10,
      trimEndSeconds: 30,
      videoCodec: 'h265',
      videoBitrate: 8,
      frameRate: 30
    });
    const trimRange = getFfmpegTrimRange(trimmedRequest);
    const args = buildFfmpegTranscodeArgs(trimmedRequest, 'input.mkv', 'output.mp4', trimRange);

    expect(args).toEqual(expect.arrayContaining(['-ss', '0:10', '-t', '0:20']));
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'libx265', '-b:v', '8M', '-r', '30']));
  });

  it('omits trim args when duration is unavailable', () => {
    const trimmedRequest = request(
      { trimStartSeconds: 10, trimEndSeconds: 30 },
      { duration: undefined }
    );
    const trimRange = getFfmpegTrimRange(trimmedRequest);
    const args = buildFfmpegTranscodeArgs(trimmedRequest, 'input.mkv', 'output.mp4', trimRange);

    expect(trimRange).toBeNull();
    expect(args).not.toContain('-ss');
    expect(args).not.toContain('-t');
  });

  it('uses the ProRes encoder for explicit ProRes MOV output', () => {
    const args = buildFfmpegTranscodeArgs(
      request({ outputFormat: 'mov', videoCodec: 'prores' }),
      'input.mkv',
      'output.mov'
    );

    expect(args).toEqual(expect.arrayContaining(['-c:v', 'prores_ks']));
  });
});

describe('buildFfmpegStreamCopyTrimArgs', () => {
  it('uses stream copy for direct/remux trimmed downloads', () => {
    const trimmedRequest = request({ trimStartSeconds: 5, trimEndSeconds: 15 });
    const trimRange = getFfmpegTrimRange(trimmedRequest);

    expect(trimRange).not.toBeNull();
    if (!trimRange) {
      throw new Error('Expected active trim range');
    }

    const args = buildFfmpegStreamCopyTrimArgs(
      trimmedRequest,
      'input.mkv',
      'output.mp4',
      trimRange
    );

    expect(args).toEqual(expect.arrayContaining(['-ss', '0:05', '-t', '0:10']));
    expect(args).toEqual(expect.arrayContaining(['-c', 'copy']));
    expect(args).toContain('output.mp4');
  });
});

describe('getYtDlpErrorMessage', () => {
  it('reports the final download error without repeating player warnings or stack traces', () => {
    const stderr = [
      'WARNING: [youtube] [jsc] TypeError: a.addOnDisposeCallback is not a function',
      '    at Object.g.H',
      'ERROR: first attempt failed',
      '\u001b[31mERROR:\u001b[0m unable to download video data: HTTP Error 403: Forbidden',
      ''
    ].join('\r\n');

    expect(getYtDlpErrorMessage(stderr, 1)).toBe(
      'ERROR: unable to download video data: HTTP Error 403: Forbidden'
    );
  });

  it('keeps the diagnostic or exit code if there is no explicit error line', () => {
    expect(getYtDlpErrorMessage('yt-dlp: invalid option\n', 2)).toBe('yt-dlp: invalid option');
    expect(getYtDlpErrorMessage('', 1)).toBe('yt-dlp exited with code 1.');
  });
});

describe('buildYtDlpArgs', () => {
  it.each([
    [2.5, 3],
    [0, 0]
  ])(
    'sets the rate (%s MB/s) and per-transfer retries (%s)',
    (speedLimitMbps, retryFailedDownloads) => {
      const args = buildYtDlpArgs({
        tempDir: '/tmp/cosmo',
        ffmpegDirectory: '/bin',
        denoPath: '/bin/deno',
        request: {
          ...request({}),
          settings: { ...settings, speedLimitMbps, retryFailedDownloads }
        },
        plan: createDownloadPlan(metadata, DEFAULT_EXPORT_SETTINGS)
      });
      if (speedLimitMbps) expect(args[args.indexOf('--limit-rate') + 1]).toBe('2500000');
      else expect(args).not.toContain('--limit-rate');
      for (const flag of ['--retries', '--fragment-retries', '--extractor-retries']) {
        expect(args[args.indexOf(flag) + 1]).toBe(String(retryFailedDownloads));
      }
      expect(args.at(-1)).toBe(metadata.url);
    }
  );

  it('does not add download sections for trimmed video output', () => {
    const trimmedRequest = request({ trimStartSeconds: 10, trimEndSeconds: 30 });
    const args = buildYtDlpArgs({
      tempDir: '/tmp/cosmo',
      ffmpegDirectory: '/bin',
      denoPath: '/bin/deno',
      request: trimmedRequest,
      plan: createDownloadPlan(trimmedRequest.metadata, trimmedRequest.exportSettings)
    });

    expect(args).not.toContain('--download-sections');
    expect(args).not.toContain('*0:10-0:30');
    expect(args[0]).toBe('--ignore-config');
    expect(args).toEqual(
      expect.arrayContaining(['--no-js-runtimes', '--js-runtimes', 'deno:/bin/deno'])
    );
  });

  it('omits download sections when trim covers the full duration', () => {
    const untrimmedRequest = request({ trimStartSeconds: 0, trimEndSeconds: 120 });
    const args = buildYtDlpArgs({
      tempDir: '/tmp/cosmo',
      ffmpegDirectory: '/bin',
      denoPath: '/bin/deno',
      request: untrimmedRequest,
      plan: createDownloadPlan(untrimmedRequest.metadata, untrimmedRequest.exportSettings)
    });

    expect(args).not.toContain('--download-sections');
  });

  it('keeps cookies and format args while ignoring external yt-dlp config', () => {
    const args = buildYtDlpArgs({
      tempDir: '/tmp/cosmo',
      ffmpegDirectory: '/bin',
      denoPath: '/bin/deno',
      request: {
        ...request({}),
        settings: {
          ...settings,
          cookiesBrowser: 'chrome'
        }
      },
      plan: createDownloadPlan(metadata, DEFAULT_EXPORT_SETTINGS)
    });

    expect(args).toEqual(
      expect.arrayContaining([
        '--ignore-config',
        '--no-js-runtimes',
        '--js-runtimes',
        'deno:/bin/deno',
        '--ffmpeg-location',
        '/bin',
        '-f',
        '--cookies-from-browser',
        'chrome',
        'https://example.com/video'
      ])
    );
  });

  it('does not add download sections for trimmed audio-only output', () => {
    const trimmedRequest = request({
      outputFormat: 'mp3',
      trimStartSeconds: 5,
      trimEndSeconds: 15
    });
    const args = buildYtDlpArgs({
      tempDir: '/tmp/cosmo',
      ffmpegDirectory: '/bin',
      denoPath: '/bin/deno',
      request: trimmedRequest,
      plan: createDownloadPlan(trimmedRequest.metadata, trimmedRequest.exportSettings)
    });

    expect(args).not.toContain('--download-sections');
    expect(args).not.toContain('*0:05-0:15');
  });
});

describe('createFinalDestinationPath', () => {
  it('wraps an explicit Windows-style output filename in a same-named folder', () => {
    expect(createFinalDestinationPath('C:\\Downloads', 'myVideo1', 'mp4', true)).toBe(
      'C:\\Downloads\\myVideo1\\myVideo1.mp4'
    );
  });

  it('wraps a POSIX-style output filename in a same-named folder on POSIX-equivalent paths', () => {
    expect(createFinalDestinationPath('/Users/me/Downloads', 'myVideo1', 'mkv', true)).toBe(
      normalize('/Users/me/Downloads/myVideo1/myVideo1.mkv')
    );
  });

  it('uses the sanitized metadata title as folder and file name for default-location downloads', () => {
    const directory = createTempDirectory();

    expect(createFinalDestinationPath(directory, 'My: Video?', 'mp4', true)).toBe(
      join(directory, 'My Video', 'My Video.mp4')
    );
  });

  it('reuses an existing folder and uniques only the filename inside it', () => {
    const directory = createTempDirectory();
    const folder = join(directory, 'myVideo1');
    mkdirSync(folder);
    writeFileSync(join(folder, 'myVideo1.mp4'), 'existing');

    expect(createFinalDestinationPath(directory, 'myVideo1', 'mp4', true)).toBe(
      join(folder, 'myVideo1 (1).mp4')
    );
  });

  it('preserves current output behavior when folder-per-download is disabled', () => {
    const directory = createTempDirectory();

    expect(createFinalDestinationPath(directory, 'myVideo1', 'mp4', false)).toBe(
      join(directory, 'myVideo1.mp4')
    );
  });
});

describe('resolveDestination', () => {
  it('builds a default destination without showing a save dialog when no save path exists', () => {
    vi.mocked(dialog.showSaveDialog).mockClear();
    const service = new DownloadService({} as never);
    const destination = (
      service as unknown as { resolveDestination: (request: DownloadStartRequest) => string }
    ).resolveDestination(request({}));

    expect(normalize(destination)).toBe(normalize('/downloads/Video.mp4'));
    expect(vi.mocked(dialog.showSaveDialog)).not.toHaveBeenCalled();
  });
});

describe('shouldTranscodeAfterSourceProbe', () => {
  it('keeps direct output when selected codecs already match the downloaded file', () => {
    expect(
      shouldTranscodeAfterSourceProbe(false, request({ videoCodec: 'h264', audioCodec: 'aac' }), {
        streams: [
          { codec_type: 'video', codec_name: 'h264' },
          { codec_type: 'audio', codec_name: 'aac' }
        ]
      })
    ).toBe(false);
  });

  it('switches to transcode when selected codecs do not match the downloaded file', () => {
    expect(
      shouldTranscodeAfterSourceProbe(false, request({ videoCodec: 'h264', audioCodec: 'aac' }), {
        streams: [
          { codec_type: 'video', codec_name: 'vp9' },
          { codec_type: 'audio', codec_name: 'opus' }
        ]
      })
    ).toBe(true);
  });

  it('does not require ffprobe-driven transcode when codecs are automatic', () => {
    expect(
      shouldTranscodeAfterSourceProbe(false, request({}), {
        streams: [
          { codec_type: 'video', codec_name: 'vp9' },
          { codec_type: 'audio', codec_name: 'opus' }
        ]
      })
    ).toBe(false);
  });

  it('preserves an existing transcode requirement', () => {
    expect(
      shouldTranscodeAfterSourceProbe(true, request({ videoCodec: 'h264' }), {
        streams: [{ codec_type: 'video', codec_name: 'h264' }]
      })
    ).toBe(true);
  });
});
