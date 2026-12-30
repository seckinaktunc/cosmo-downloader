// Opt in with COSMO_MEDIA_TESTS=1 after provisioning the current platform's binaries.
// Synthetic media and an ephemeral loopback server keep this independent of live providers.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { WebContents } from 'electron';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { videoPresets } from '@shared/exportPresets';
import { normalizeExportSettings } from '@renderer/lib/exportSettings';
import type { DownloadProgress, DownloadStartRequest, ExportSettings } from '@shared/types';
import { BinaryService } from '@main/services/binaryService';
import { HistoryService } from '@main/services/historyService';
import { QueueService } from '@main/services/queueService';
import { DownloadService } from '@main/services/downloadService';
import * as downloadArguments from '@main/services/downloadArguments';

vi.mock('electron', () => ({
  app: { getPath: () => sandbox, getAppPath: () => process.cwd() },
  webContents: { getAllWebContents: () => [] }
}));

let sandbox: string;
const sender = { send: vi.fn(), isDestroyed: () => false } as unknown as WebContents;

describe.runIf(process.env.COSMO_MEDIA_TESTS === '1')('bundled media engine', () => {
  const binaries = new BinaryService();
  const engine = new DownloadService(binaries);
  let origin: string;
  let segmentAttempts = 0;
  let failures = 0;
  let stalled = false;
  let holdRetry = false;
  const server = createServer((req, res) => {
    const name = req.url?.slice(1) ?? '';
    if (name === 'chunked.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Transfer-Encoding': 'chunked' });
      res.end(readFileSync(join(sandbox, 'fast.mp4')));
      return;
    }
    if (name === 'stalled.mp4') {
      stalled = true;
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': 1_000_000 });
      res.write(Buffer.alloc(1024));
      return;
    }
    if (name === 'part1.ts' && ++segmentAttempts <= failures) {
      if (holdRetry && segmentAttempts > 1) return;
      res.writeHead(404).end();
      return;
    }
    if (!/^[\w.-]+\.(mp4|mkv|webm|m3u8|ts|m4s|mpd)$/.test(name)) {
      res.writeHead(404).end();
      return;
    }
    const types: Record<string, string> = {
      m3u8: 'application/vnd.apple.mpegurl',
      mpd: 'application/dash+xml',
      mkv: 'video/x-matroska',
      webm: 'video/webm',
      ts: 'video/mp2t'
    };
    try {
      const data = readFileSync(join(sandbox, name));
      res.writeHead(200, {
        'Content-Type': types[name.split('.').at(-1)!] ?? 'video/mp4',
        'Content-Length': data.length
      });
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  });

  function ffmpeg(...args: string[]): Buffer {
    return execFileSync(binaries.getPaths().ffmpeg, ['-v', 'error', ...args], {
      cwd: sandbox,
      timeout: 20_000,
      windowsHide: true
    });
  }

  function summary(file: string): {
    format: { format_name: string; duration: string };
    streams: {
      codec_name: string;
      nb_read_frames: string;
      start_time: string;
      duration: string;
      width?: number;
      height?: number;
    }[];
  } {
    return JSON.parse(
      execFileSync(
        binaries.getPaths().ffprobe!,
        [
          '-v',
          'error',
          '-count_frames',
          '-show_entries',
          'stream=codec_name,nb_read_frames,start_time,duration,width,height:format=format_name,duration',
          '-of',
          'json',
          file
        ],
        { encoding: 'utf8', cwd: sandbox, timeout: 10_000, windowsHide: true }
      )
    );
  }

  function hash(file: string, stream = 'v'): string {
    return ffmpeg(
      '-i',
      file,
      '-map',
      '0:' + stream + ':0',
      '-c',
      'copy',
      '-f',
      'hash',
      'pipe:1'
    ).toString();
  }

  function request(
    source: string,
    settings: Partial<ExportSettings>,
    gpuVideoEncoding: DownloadStartRequest['settings']['gpuVideoEncoding'] = 'cpu'
  ): DownloadStartRequest {
    return {
      metadata: {
        requestId: source,
        title: 'Result',
        url: origin + source,
        duration: 8,
        formats: [],
        containers: [],
        videoCodecs: ['h264'],
        audioCodecs: source === 'silent.mp4' ? [] : ['aac'],
        fpsOptions: [25]
      },
      settings: {
        ...createDefaultSettings(sandbox),
        hardwareAcceleration: false,
        gpuVideoEncoding,
        cookiesBrowser: 'none',
        retryFailedDownloads: 1
      },
      exportSettings: { ...DEFAULT_EXPORT_SETTINGS, ...settings }
    };
  }

  function download(
    source: string,
    settings: Partial<ExportSettings>,
    options?: {
      queueItemId?: string;
      onProgress?: (progress: DownloadProgress) => void;
      gpuVideoEncoding?: DownloadStartRequest['settings']['gpuVideoEncoding'];
    }
  ): ReturnType<DownloadService['start']> {
    return engine.start(sender, request(source, settings, options?.gpuVideoEncoding), {
      queueItemId: options?.queueItemId,
      onProgress: options?.onProgress,
      suppressNotification: true
    });
  }

  async function exported(source: string, settings: Partial<ExportSettings>): Promise<string> {
    const result = await download(source, settings);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.data.stage).toBe('completed');
    return result.data.outputPath!;
  }

  beforeAll(async () => {
    sandbox = mkdtempSync(join(tmpdir(), 'cosmo-media-'));
    const input = [
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=160x90:rate=25:duration=8',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=500:duration=8',
      '-c:v',
      'libx264',
      '-sc_threshold',
      '0',
      '-c:a',
      'aac'
    ];
    ffmpeg(...input, '-g', '200', 'source.mp4');
    ffmpeg('-i', 'source.mp4', '-c', 'copy', '-movflags', '+faststart', 'fast.mp4');
    const fast = readFileSync(join(sandbox, 'fast.mp4'));
    writeFileSync(join(sandbox, 'half.mp4'), fast.subarray(0, Math.floor(fast.length / 2)));
    writeFileSync(join(sandbox, 'tail.mp4'), fast.subarray(0, -60));
    ffmpeg('-i', 'source.mp4', '-an', '-c:v', 'copy', 'silent.mp4');
    ffmpeg(
      ...input,
      '-g',
      '50',
      '-hls_time',
      '2',
      '-hls_segment_filename',
      'part%d.ts',
      'list.m3u8'
    );
    ffmpeg('-i', 'source.mp4', '-c', 'copy', 'source.mkv');
    ffmpeg(
      '-i',
      'source.mp4',
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'realtime',
      '-cpu-used',
      '8',
      '-c:a',
      'libopus',
      'vp9.webm'
    );
    ffmpeg('-i', 'vp9.webm', '-c', 'copy', '-f', 'matroska', 'mislabeled.webm');
    ffmpeg('-i', 'source.mp4', '-c', 'copy', '-f', '3gp', 'mobile.mp4');
    for (const [name, video, audio] of [
      ['split', 'source.mp4', 'source.mp4'],
      ['web', 'vp9.webm', 'vp9.webm'],
      ['mixed', 'vp9.webm', 'source.mp4']
    ]) {
      ffmpeg(
        '-i',
        video,
        '-i',
        audio,
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-c',
        'copy',
        '-f',
        'dash',
        '-init_seg_name',
        name + '-init-$RepresentationID$.$ext$',
        '-media_seg_name',
        name + '-chunk-$RepresentationID$-$Number$.$ext$',
        name + '.mpd'
      );
    }
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject).listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No local test port');
    origin = `http://127.0.0.1:${address.port}/`;
  }, 30_000);

  afterAll(async () => {
    await engine.cancelAndWait();
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (sandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 3 });
  });

  it('rejects a permanently missing HLS segment without publishing partial output', async () => {
    segmentAttempts = 0;
    failures = Infinity;
    const history = new HistoryService(join(sandbox, 'history.json'));
    const onProgress = vi.fn();
    const queue = new QueueService(engine, history, join(sandbox, 'queue.json'), undefined, {
      onProgress
    });
    try {
      expect((await queue.add(request('list.m3u8', {}))).ok).toBe(true);
      expect(queue.start(sender).ok).toBe(true);
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false), { timeout: 25_000 });
      expect(segmentAttempts).toBeGreaterThan(1);
      expect(queue.getSnapshot().items).toMatchObject([{ status: 'failed' }]);
      expect(history.get()).toMatchObject([{ status: 'failed' }]);
      expect(history.get()[0].outputPath).toBeUndefined();
      expect(
        onProgress.mock.calls.map(([, p]) => p.stage).filter((stage) => stage !== 'downloading')
      ).toEqual(['failed']);
    } finally {
      await queue.stopAndWait();
      await queue.dispose();
      await history.dispose();
    }
    expect(
      readdirSync(sandbox).some((name) => name.startsWith('Result') || name.startsWith('.cosmo-'))
    ).toBe(false);
  }, 30_000);

  it('drains the yt-dlp process tree while FFmpeg is merging live DASH streams', async () => {
    // Pace only the first input of the real merger so the test can observe
    // its temporary output before issuing the same shutdown as app quit.
    const args = downloadArguments.buildYtDlpArgs;
    const paced = vi
      .spyOn(downloadArguments, 'buildYtDlpArgs')
      .mockImplementationOnce((input) => [
        '--postprocessor-args',
        'Merger+ffmpeg_i1:-re',
        ...args(input)
      ]);
    const owned = new DownloadService(binaries);
    const before = readdirSync(sandbox).filter((name) => name.startsWith('Result'));
    const task = owned.start(sender, request('split.mpd', {}), { suppressNotification: true });
    try {
      await vi.waitFor(
        () => {
          const staging = readdirSync(sandbox).find((name) => name.startsWith('.cosmo-'));
          expect(
            staging && readdirSync(join(sandbox, staging)).some((name) => name.includes('.temp.'))
          ).toBe(true);
        },
        { timeout: 15000 }
      );
    } finally {
      paced.mockRestore();
      await owned.cancelAndWait();
    }
    expect(await task).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(owned.isActive()).toBe(false);
    expect(readdirSync(sandbox).filter((name) => name.startsWith('Result'))).toEqual(before);
    expect(readdirSync(sandbox).some((name) => name.startsWith('.cosmo-'))).toBe(false);
  }, 30000);

  it('recovers a transient HLS failure without losing frames', async () => {
    segmentAttempts = 0;
    failures = 1;
    const file = await exported('list.m3u8', {});
    expect(segmentAttempts).toBeGreaterThan(1);
    expect(summary(file).streams[0].nb_read_frames).toBe('200');
  }, 30_000);

  it('cancels a retried HLS segment without disrupting a concurrent split download', async () => {
    const before = readdirSync(sandbox).filter((name) => name.startsWith('Result'));
    const progress: DownloadProgress[] = [];
    segmentAttempts = 0;
    failures = Infinity;
    holdRetry = true;
    const interrupted = download(
      'list.m3u8',
      {},
      { queueItemId: 'segment', onProgress: (p) => progress.push(p) }
    );
    const parallel = download('split.mpd', {}, { queueItemId: 'split' });
    try {
      await vi.waitFor(() => expect(segmentAttempts).toBeGreaterThan(1), { timeout: 20_000 });
      engine.cancel('segment');
      const [failed, completed] = await Promise.all([interrupted, parallel]);
      expect(failed).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
      expect(progress.filter((p) => p.stage !== 'downloading')).toMatchObject([
        { stage: 'cancelled' }
      ]);
      if (!completed.ok) throw new Error(completed.error.message);
      expect(hash(completed.data.outputPath!)).toBe(hash('source.mp4'));
      expect(
        readdirSync(sandbox).filter((name) => name.startsWith('Result') && !before.includes(name))
      ).toEqual([basename(completed.data.outputPath!)]);
      expect(readdirSync(sandbox).some((name) => name.startsWith('.cosmo-'))).toBe(false);
    } finally {
      engine.cancel('segment');
      engine.cancel('split');
      holdRetry = false;
      failures = 0;
      await Promise.allSettled([interrupted, parallel]);
    }
  }, 45_000);

  it('preserves byte samples for chunked media without inventing a percentage', async () => {
    const readings: DownloadProgress[] = [];
    const result = await download('chunked.mp4', {}, { onProgress: (p) => readings.push(p) });
    if (!result.ok) throw new Error(result.error.message);
    const unknown = readings.filter(
      (p) =>
        p.stage === 'downloading' &&
        (p.downloadedBytes ?? 0) > 0 &&
        !p.totalBytes &&
        p.percentage !== 100
    );
    expect(unknown.length).toBeGreaterThan(0);
    expect(unknown.map((p) => p.percentage)).toEqual(unknown.map(() => undefined));
    expect(readings.at(-1)).toMatchObject({ stage: 'completed', percentage: 100 });
    expect(hash(result.data.outputPath!)).toBe(hash('fast.mp4'));
  }, 30_000);

  it('keeps all frames when Auto receives video with no audio', async () => {
    const file = await exported('silent.mp4', {});
    expect(summary(file).streams).toMatchObject([{ codec_name: 'h264', nb_read_frames: '200' }]);
  }, 30_000);

  it.each([
    ['half.mp4', 'mp4'],
    ['half.mp4', 'mkv'],
    ['half.mp4', 'mp3'],
    ['tail.mp4', 'mp4']
  ] as const)(
    'refuses incomplete %s with a matching HTTP length before publishing %s',
    async (source, outputFormat) => {
      const before = readdirSync(sandbox).filter((name) => name.startsWith('Result'));
      const progress: DownloadProgress[] = [];
      const result = await download(
        source,
        { outputFormat },
        { onProgress: (p) => progress.push(p) }
      );
      expect(result).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
      expect(progress.at(-1)?.stage).toBe('failed');
      expect(progress.some((p) => p.stage === 'completed')).toBe(false);
      expect(readdirSync(sandbox).filter((name) => name.startsWith('Result'))).toEqual(before);
      expect(readdirSync(sandbox).some((name) => name.startsWith('.cosmo-'))).toBe(false);
    },
    30_000
  );

  it('keeps complete fast-start and variable-rate media when provider duration is unknown', async () => {
    ffmpeg(
      '-i',
      'fast.mp4',
      '-vf',
      "select='if(lt(t,4),not(mod(n,2)),1)'",
      '-fps_mode',
      'vfr',
      '-c:v',
      'libx264',
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      'variable.mp4'
    );
    for (const source of ['fast.mp4', 'variable.mp4']) {
      const input = request(source, {});
      delete input.metadata.duration;
      const result = await engine.start(sender, input, { suppressNotification: true });
      if (!result.ok) throw new Error(result.error.message);
      expect(hash(result.data.outputPath!)).toBe(hash(source));
      expect(summary(result.data.outputPath!).streams[0].nb_read_frames).toBe(
        source === 'fast.mp4' ? '200' : '150'
      );
    }
  }, 45_000);

  it('accepts deliberately short sources with stale provider duration across export paths', async () => {
    ffmpeg('-i', 'fast.mp4', '-t', '0.32', '-c:v', 'libx264', '-c:a', 'aac', 'brief.mp4');
    for (const outputFormat of ['mp4', 'mkv', 'mp3'] as const) {
      const file = await exported('brief.mp4', { outputFormat });
      const output = summary(file);
      if (outputFormat !== 'mp3') expect(output.streams[0].nb_read_frames).toBe('8');
      expect(Number(output.format.duration)).toBeGreaterThan(0.25);
      expect(Number(output.format.duration)).toBeLessThan(0.5);
    }
  }, 45_000);

  const shareable = videoPresets.find((preset) => preset.id === 'small-shareable')!.settings;

  function generatePresetSource(file: string, size: string, rate: number): void {
    ffmpeg(
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=${size}:rate=${rate}:duration=2`,
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=500:duration=2',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      file
    );
  }

  function frameTimes(file: string): number[] {
    return execFileSync(
      binaries.getPaths().ffprobe!,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'packet=pts_time',
        '-of',
        'csv=p=0',
        file
      ],
      { encoding: 'utf8', cwd: sandbox, timeout: 10_000, windowsHide: true }
    )
      .trim()
      .split(/\r?\n/)
      .map(Number)
      .sort((a, b) => a - b);
  }

  function expectShareable(file: string, width: number, height: number, rate: number): void {
    expect(summary(file).streams).toMatchObject([
      { codec_name: 'h264', width, height, nb_read_frames: String(2 * rate) },
      { codec_name: 'aac' }
    ]);
    const times = frameTimes(file);
    expect(times).toHaveLength(2 * rate);
    times.forEach((timestamp, index) => expect(timestamp).toBeCloseTo(index / rate, 5));
  }

  it.each([
    ['1440x810', 60, 1280, 720, 30],
    ['1280x720', 30, 1280, 720, 30],
    ['640x360', 24, 640, 360, 24],
    ['1440x810', 24, 1280, 720, 24],
    ['640x360', 60, 640, 360, 30]
  ] as const)(
    'applies Small & Shareable to %s at %i fps without extractor dimensions',
    async (size, fps, width, height, rate) => {
      const source = `share-${size}-${fps}.mp4`;
      generatePresetSource(source, size, fps);
      const input = request(source, shareable);
      input.metadata.duration = 2;
      input.metadata.fpsOptions = [];
      input.exportSettings = normalizeExportSettings(input.exportSettings, input.metadata);
      const result = await engine.start(sender, input, { suppressNotification: true });
      if (!result.ok) throw new Error(result.error.message);
      expectShareable(result.data.outputPath!, width, height, rate);
    },
    35_000
  );

  it('limits high-rate bursts without duplicating the slower frames in a variable-rate source', async () => {
    generatePresetSource('burst-input.mp4', '320x180', 60);
    ffmpeg(
      '-i',
      'burst-input.mp4',
      '-vf',
      "select='if(lt(t,1.7),not(mod(n,4)),1)'",
      '-fps_mode',
      'vfr',
      '-c:v',
      'libx264',
      '-c:a',
      'copy',
      'burst.mp4'
    );
    const source = frameTimes('burst.mp4');
    expect(source).toHaveLength(44);
    const output = frameTimes(await exported('burst.mp4', shareable));
    expect(output.length).toBeLessThan(source.length);
    expect(output.filter((time) => time < 1.5)).toEqual(source.filter((time) => time < 1.5));
    expect(output.at(-1)).toBeGreaterThan(1.9);
    for (let index = 1; index < output.length; index++) {
      expect(output[index] - output[index - 1]).toBeGreaterThanOrEqual(1 / 30 - 0.000001);
    }
  }, 30_000);

  it('preserves Small & Shareable when a playlist entry resolves to a larger-only source', async () => {
    generatePresetSource('playlist-large.mp4', '1440x810', 60);
    const input = request('playlist-large.mp4', shareable);
    // The metadata stub maps this playlist ID directly to our loopback fixture.
    const url = 'https://youtu.be/abcdefg1234';
    const history = new HistoryService(join(sandbox, 'preset-history.json'));
    const queue = new QueueService(engine, history, join(sandbox, 'preset-queue.json'), {
      cancel: vi.fn(),
      playlistBrowser: vi.fn(),
      fetch: async ({ requestId }) => ({
        requestId,
        source: 'fresh',
        logPath: join(sandbox, 'preset-fetch.log'),
        result: {
          ok: true,
          data: {
            ...input.metadata,
            requestId,
            duration: 2,
            fpsOptions: [60],
            formats: [{ id: 'only', height: 810, fps: 60, extension: 'mp4' }]
          }
        }
      })
    });
    try {
      expect(
        queue.addPlaylist({
          ...input,
          indices: [0],
          includeDuplicates: false,
          metadata: {
            ...input.metadata,
            playlist: { entries: [{ id: 'one', title: 'Large', url }] }
          }
        })
      ).toMatchObject({ ok: true, data: { added: 1 } });
      expect(queue.start(sender).ok).toBe(true);
      await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false), { timeout: 30_000 });
      const [entry] = history.get();
      expect(entry).toMatchObject({ status: 'completed' });
      expectShareable(entry.outputPath!, 1280, 720, 30);
    } finally {
      await queue.stopAndWait();
      await queue.dispose();
      await history.dispose();
    }
  }, 40_000);

  it('remuxes progressive MP4 as real Matroska', async () => {
    const file = await exported('source.mp4', { outputFormat: 'mkv' });
    expect(summary(file).format.format_name).toContain('matroska');
  }, 30_000);

  it('encodes WebM with playable automatic codecs', async () => {
    const file = await exported('source.mp4', { outputFormat: 'webm' });
    expect(summary(file).streams.map((s) => s.codec_name)).toEqual(['vp9', 'opus']);
  }, 30_000);

  it.each([
    ['vp9', 'auto'],
    ['vp9', 'opus'],
    ['vp9', 'vorbis'],
    ['av1', 'auto'],
    ['av1', 'opus'],
    ['av1', 'vorbis']
  ] as const)(
    'exports real WebM with %s video and %s audio',
    async (videoCodec, audioCodec) => {
      const output = summary(
        await exported('source.mp4', { outputFormat: 'webm', videoCodec, audioCodec })
      );
      expect(output.format.format_name.split(',')).toContain('webm');
      expect(output.streams.map((s) => s.codec_name)).toEqual([
        videoCodec,
        audioCodec === 'auto' ? 'opus' : audioCodec
      ]);
      expect(output.streams[0].nb_read_frames).toBe('200');
    },
    45_000
  );

  it.each(['vp9', 'av1'] as const)(
    'preserves silent video in WebM with %s and Auto audio',
    async (videoCodec) => {
      const output = summary(await exported('silent.mp4', { outputFormat: 'webm', videoCodec }));
      expect(output.streams).toMatchObject([{ codec_name: videoCodec, nb_read_frames: '200' }]);
    },
    45_000
  );

  it.each([
    ['mp3', 'mp3'],
    ['wav', 'pcm_s16le']
  ] as const)(
    'extracts %s without retaining video',
    async (outputFormat, codec) => {
      const file = await exported('source.mp4', { outputFormat });
      expect(summary(file).streams.map((s) => s.codec_name)).toEqual([codec]);
    },
    30_000
  );

  it('distinguishes related containers even when the source extension and MIME are misleading', async () => {
    const webm = await exported('mislabeled.webm', { outputFormat: 'webm' });
    expect(readFileSync(webm).subarray(0, 64).includes('webm')).toBe(true);
    expect(hash(webm)).toBe(hash('vp9.webm'));
    const mp4 = await exported('mobile.mp4', { outputFormat: 'mp4' });
    expect(readFileSync(mp4).subarray(8, 12).toString()).not.toMatch(/^3gp/);
    expect(hash(mp4)).toBe(hash('source.mp4'));
  }, 45_000);

  it('remuxes MKV to MP4 and preserves native Auto without encoding', async () => {
    for (const input of ['source.mkv', 'source.mp4']) {
      const file = await exported(input, {});
      const output = summary(file);
      expect(output.format.format_name.split(',')).toContain('mp4');
      expect(output.streams.map((s) => s.codec_name)).toEqual(['h264', 'aac']);
      expect(hash(file)).toBe(hash(input));
      expect(hash(file, 'a')).toBe(hash(input, 'a'));
    }
  }, 45_000);

  // Optionally choose a writable parent on a separate physical or logical volume.
  it('retains the per-title folder across a retry', async () => {
    const parent = mkdtempSync(join(sandbox, 'cosmo-per-title-'));
    const savePath = join(parent, 'Song.mp4');
    const job = request('list.m3u8', { savePath });
    job.settings.createFolderPerDownload = true;
    try {
      failures = 1;
      segmentAttempts = 0;
      const result = await engine.start(sender, job, { suppressNotification: true });
      if (!result.ok) throw new Error(result.error.message);
      expect(segmentAttempts).toBeGreaterThan(1);
      const file = join(parent, 'Song', 'Song.mp4');
      expect(result.data.outputPath).toBe(file);
      expect(summary(file).streams[0].nb_read_frames).toBe('200');
      expect(readdirSync(parent)).toEqual(['Song']);
    } finally {
      failures = 0;
    }
  }, 45_000);

  it('publishes a retry under a long Unicode path on the requested volume', async () => {
    const other = process.env.COSMO_TEST_SECOND_VOLUME;
    const base = resolve(other || sandbox);
    const parent = mkdtempSync(join(base, 'cosmo-volume-'));
    const savePath = join(parent, 'a'.repeat(106), 'b'.repeat(108), 'Test % 你好 Şarkı #1 (2).mp4');
    try {
      if (other) expect(statSync(parent).dev).not.toBe(statSync(sandbox).dev);
      failures = 1;
      segmentAttempts = 0;
      const file = await exported('list.m3u8', { savePath });
      expect(segmentAttempts).toBeGreaterThan(1);
      expect(file).toBe(savePath);
      expect(summary(file).streams[0].nb_read_frames).toBe('200');
      expect(readdirSync(dirname(file))).toEqual([basename(file)]);
    } finally {
      failures = 0;
      if (dirname(parent) === base && /^cosmo-volume-[\da-z]{6}$/i.test(basename(parent)))
        rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 45_000);

  it('cancels a stalled transfer, cleans staging and accepts a retry', async () => {
    const interrupted = download('stalled.mp4', {});
    await vi.waitFor(() => expect(stalled).toBe(true), { timeout: 15_000 });
    engine.cancel();
    expect(await interrupted).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(readdirSync(sandbox).some((name) => name.startsWith('.cosmo-'))).toBe(false);
    expect(summary(await exported('source.mp4', {})).streams[0].nb_read_frames).toBe('200');
  }, 30_000);

  it.each([
    ['source.mp4', 3, 5],
    ['source.mp4', 0, 3],
    ['source.mp4', 6, 8],
    ['source.mp4', 0, 8],
    ['split.mpd', 3, 5]
  ] as const)(
    'exports %s from %i to %i seconds with correct long-GOP boundaries',
    async (source, start, end) => {
      const file = await exported(source, { trimStartSeconds: start, trimEndSeconds: end });
      const info = summary(file);
      expect(Number(info.format.duration)).toBeCloseTo(end - start, 1);
      expect(info.streams[0].nb_read_frames).toBe(String((end - start) * 25));
      expect(Math.abs(Number(info.streams[1].duration) - (end - start))).toBeLessThanOrEqual(
        1024 / 44100
      );
      if (start === 0 && end === 8) expect(hash(file)).toBe(hash('source.mp4'));
      expect(
        Math.abs(Number(info.streams[0].start_time) - Number(info.streams[1].start_time))
      ).toBeLessThan(0.04);
      const pixels = (input: string, start: string): Buffer =>
        ffmpeg(
          '-ss',
          start,
          '-i',
          input,
          '-frames:v',
          '1',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'gray',
          'pipe:1'
        );
      for (const offset of [0, end - start - 1 / 25]) {
        const reference = pixels('source.mp4', String(start + offset));
        const result = pixels(file, String(offset));
        expect(result.length).toBe(160 * 90);
        const meanDifference =
          result.reduce((sum, value, i) => sum + Math.abs(reference[i] - value), 0) / result.length;
        expect(meanDifference).toBeLessThan(4);
      }
    },
    30_000
  );

  it('recovers a non-keyframe trim using CPU when the selected encoder is unavailable', async () => {
    const result = await download(
      'source.mp4',
      { trimStartSeconds: 3, trimEndSeconds: 5 },
      { gpuVideoEncoding: process.platform === 'darwin' ? 'nvenc' : 'videotoolbox' }
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(readFileSync(result.data.logPath!, 'utf8')).toContain('Retrying with CPU encoding');
    const info = summary(result.data.outputPath!);
    expect(info.streams[0]).toMatchObject({ codec_name: 'h264', nb_read_frames: '50' });
    expect(Number(info.format.duration)).toBeCloseTo(2, 1);
  }, 45_000);

  it('cancels after receiving real encoder progress without publishing a partial clip', async () => {
    const savePath = join(sandbox, 'cancelled.webm');
    let cancelled = false;
    const result = await download(
      'source.mp4',
      { outputFormat: 'webm', videoCodec: 'av1', trimStartSeconds: 1, trimEndSeconds: 7, savePath },
      {
        onProgress(progress) {
          if (!cancelled && progress.stage === 'processing' && (progress.percentage ?? 0) > 0) {
            cancelled = true;
            engine.cancel();
          }
        }
      }
    );
    expect(cancelled).toBe(true);
    expect(result).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(
      readdirSync(sandbox).some((name) => name.startsWith('.cosmo-') || name === basename(savePath))
    ).toBe(false);
  }, 45_000);

  it('exports exactly the selected audio samples', async () => {
    const file = await exported('source.mp4', {
      outputFormat: 'wav',
      trimStartSeconds: 3,
      trimEndSeconds: 5
    });
    const info = summary(file);
    expect(info.streams.map((s) => s.codec_name)).toEqual(['pcm_s16le']);
    expect(Number(info.format.duration)).toBe(2);
    expect(ffmpeg('-i', file, '-f', 's16le', 'pipe:1')).toEqual(
      ffmpeg('-ss', '3', '-i', 'source.mp4', '-t', '2', '-vn', '-f', 's16le', 'pipe:1')
    );
  }, 30_000);

  it('retains matching VP9/Opus and only converts incompatible audio from DASH', async () => {
    for (const source of ['web.mpd', 'mixed.mpd']) {
      const file = await exported(source, {
        outputFormat: 'webm',
        videoCodec: 'vp9',
        audioCodec: 'opus'
      });
      const info = summary(file);
      expect(info.streams.map((s) => s.codec_name)).toEqual(['vp9', 'opus']);
      expect(Number(info.format.duration)).toBeCloseTo(8, 1);
      expect(hash(file)).toBe(hash('vp9.webm'));
      if (source === 'web.mpd') {
        // DASH packaging can trim the Opus pre-roll. Compare the bytes actually served.
        const parts = readdirSync(sandbox)
          .filter((name) => name.startsWith('web-chunk-1-'))
          .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
        const sourceAudio = 'concat:web-init-1.webm|' + parts.join('|');
        expect(hash(file, 'a'), sourceAudio).toBe(hash(sourceAudio, 'a'));
      }
    }
  }, 45_000);

  it('preserves encoded video packets of matching split streams and audio-only conversions', async () => {
    const source = hash('source.mp4');
    const file = await exported('split.mpd', { videoCodec: 'h264', audioCodec: 'aac' });
    expect(summary(file).streams.map((s) => s.codec_name)).toEqual(['h264', 'aac']);
    expect(Number(summary(file).format.duration)).toBeCloseTo(8, 1);
    expect(hash(file)).toBe(source);
    expect(hash(file, 'a')).toBe(hash('source.mp4', 'a'));
    const mixed = await exported('split.mpd', { videoCodec: 'h264', audioCodec: 'mp3' });
    expect(summary(mixed).streams.map((s) => s.codec_name)).toEqual(['h264', 'mp3']);
    expect(hash(mixed)).toBe(source);
  }, 45_000);
});
