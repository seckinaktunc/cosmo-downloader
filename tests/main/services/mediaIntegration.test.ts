// Opt in with COSMO_MEDIA_TESTS=1 after provisioning the current platform's binaries.
// Synthetic media and an ephemeral loopback server keep this independent of live providers.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebContents } from 'electron';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadStartRequest, ExportSettings } from '@shared/types';
import { BinaryService } from '@main/services/binaryService';
import { DownloadService } from '@main/services/downloadService';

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
  const server = createServer((req, res) => {
    const name = req.url?.slice(1) ?? '';
    if (name === 'stalled.mp4') {
      stalled = true;
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': 1_000_000 });
      res.write(Buffer.alloc(1024));
      return;
    }
    if (name === 'part1.ts' && ++segmentAttempts <= failures) {
      res.writeHead(404).end();
      return;
    }
    if (!/^[\w.-]+\.(mp4|m3u8|ts|m4s|mpd)$/.test(name)) {
      res.writeHead(404).end();
      return;
    }
    const types: Record<string, string> = {
      m3u8: 'application/vnd.apple.mpegurl',
      mpd: 'application/dash+xml',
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
    streams: { codec_name: string; nb_read_frames: string; start_time: string }[];
  } {
    return JSON.parse(
      execFileSync(
        binaries.getPaths().ffprobe!,
        [
          '-v',
          'error',
          '-count_frames',
          '-show_entries',
          'stream=codec_name,nb_read_frames,start_time:format=format_name,duration',
          '-of',
          'json',
          file
        ],
        { encoding: 'utf8', cwd: sandbox, timeout: 10_000, windowsHide: true }
      )
    );
  }

  function download(
    source: string,
    settings: Partial<ExportSettings>
  ): ReturnType<DownloadService['start']> {
    const input: DownloadStartRequest = {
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
        gpuVideoEncoding: 'cpu',
        cookiesBrowser: 'none',
        retryFailedDownloads: 1
      },
      exportSettings: { ...DEFAULT_EXPORT_SETTINGS, ...settings }
    };
    return engine.start(sender, input, { suppressNotification: true });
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
    ffmpeg('-i', 'source.mp4', '-map', '0', '-c', 'copy', '-f', 'dash', 'split.mpd');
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
    const result = await download('list.m3u8', {});
    expect(segmentAttempts).toBeGreaterThan(1);
    expect(result).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    expect(
      readdirSync(sandbox).some((name) => name.startsWith('Result') || name.startsWith('.cosmo-'))
    ).toBe(false);
  }, 30_000);

  it('recovers a transient HLS failure without losing frames', async () => {
    segmentAttempts = 0;
    failures = 1;
    const file = await exported('list.m3u8', {});
    expect(segmentAttempts).toBeGreaterThan(1);
    expect(summary(file).streams[0].nb_read_frames).toBe('200');
  }, 30_000);

  it('keeps all frames when Auto receives video with no audio', async () => {
    const file = await exported('silent.mp4', {});
    expect(summary(file).streams).toMatchObject([{ codec_name: 'h264', nb_read_frames: '200' }]);
  }, 30_000);

  it('remuxes progressive MP4 as real Matroska', async () => {
    const file = await exported('source.mp4', { outputFormat: 'mkv' });
    expect(summary(file).format.format_name).toContain('matroska');
  }, 30_000);

  it('encodes WebM with playable automatic codecs', async () => {
    const file = await exported('source.mp4', { outputFormat: 'webm' });
    expect(summary(file).streams.map((s) => s.codec_name)).toEqual(['vp9', 'opus']);
  }, 30_000);

  it('honors explicit AV1 and Vorbis WebM codecs', async () => {
    const file = await exported('source.mp4', {
      outputFormat: 'webm',
      videoCodec: 'av1',
      audioCodec: 'vorbis'
    });
    expect(summary(file).streams.map((s) => s.codec_name)).toEqual(['av1', 'vorbis']);
  }, 30_000);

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

  it('cancels a stalled transfer, cleans staging and accepts a retry', async () => {
    const interrupted = download('stalled.mp4', {});
    await vi.waitFor(() => expect(stalled).toBe(true), { timeout: 15_000 });
    engine.cancel();
    expect(await interrupted).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(readdirSync(sandbox).some((name) => name.startsWith('.cosmo-'))).toBe(false);
    expect(summary(await exported('source.mp4', {})).streams[0].nb_read_frames).toBe('200');
  }, 30_000);

  it('exports the requested non-keyframe interval of a long GOP', async () => {
    const file = await exported('source.mp4', { trimStartSeconds: 3, trimEndSeconds: 5 });
    const info = summary(file);
    expect(Number(info.format.duration)).toBeCloseTo(2, 1);
    expect(info.streams[0].nb_read_frames).toBe('50');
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
    for (const offset of [0, 1.96]) {
      const reference = pixels('source.mp4', String(3 + offset));
      const result = pixels(file, String(offset));
      expect(result.length).toBe(160 * 90);
      const meanDifference =
        result.reduce((sum, value, i) => sum + Math.abs(reference[i] - value), 0) / result.length;
      expect(meanDifference).toBeLessThan(4);
    }
  }, 30_000);

  it('preserves encoded video packets of matching split streams and audio-only conversions', async () => {
    const hash = (file: string): string =>
      ffmpeg('-i', file, '-map', '0:v:0', '-c:v', 'copy', '-f', 'hash', 'pipe:1').toString();
    const source = hash('source.mp4');
    const file = await exported('split.mpd', { videoCodec: 'h264', audioCodec: 'aac' });
    expect(summary(file).streams.map((s) => s.codec_name)).toEqual(['h264', 'aac']);
    expect(hash(file)).toBe(source);
    const mixed = await exported('source.mp4', { videoCodec: 'h264', audioCodec: 'mp3' });
    expect(summary(mixed).streams.map((s) => s.codec_name)).toEqual(['h264', 'mp3']);
    expect(hash(mixed)).toBe(source);
  }, 45_000);
});
