import { EventEmitter } from 'events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PassThrough } from 'stream';
import type { WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadStartRequest } from '@shared/types';
import type { BinaryService } from '@main/services/binaryService';
import { DownloadService } from '@main/services/downloadService';
import { killProcessTree, spawnProcess } from '@main/utils/process';

vi.mock('electron', () => ({
  app: { getPath: () => directory },
  Notification: { isSupported: () => false },
  webContents: { getAllWebContents: () => [] }
}));

vi.mock('@main/utils/process', () => ({
  spawnProcess: vi.fn(),
  killProcessTree: vi.fn()
}));

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  constructor(
    readonly cwd: string,
    readonly args: string[]
  ) {
    super();
  }
  finish(name = 'source.mp4', content = 'video'): void {
    writeFileSync(join(this.cwd, name), content);
    this.emit('close', 0);
  }
}

let directory: string;
let service: DownloadService;
const jobs: FakeChild[] = [];
const sender = { send: vi.fn(), isDestroyed: () => false } as unknown as WebContents;
const binaries = {
  getPaths: () => ({ ytdlp: 'yt-dlp', deno: 'deno', ffmpeg: 'ffmpeg' })
} as BinaryService;

function request(): DownloadStartRequest {
  return {
    metadata: {
      requestId: 'one',
      title: 'One',
      uploader: 'Sample',
      url: 'https://example.test/one',
      formats: [],
      containers: [],
      videoCodecs: [],
      audioCodecs: [],
      fpsOptions: []
    },
    settings: { ...createDefaultSettings(directory), fileNameTemplate: '{uploader} - {title}' },
    exportSettings: { ...DEFAULT_EXPORT_SETTINGS }
  };
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cosmo-jobs-'));
  service = new DownloadService(binaries);
  vi.mocked(spawnProcess).mockImplementation((_command, args, options) => {
    const child = new FakeChild(options!.cwd!, args);
    jobs.push(child);
    return child as unknown as ReturnType<typeof spawnProcess>;
  });
});

afterEach(() => {
  vi.clearAllMocks();
  jobs.length = 0;
  rmSync(directory, { recursive: true, force: true });
});

describe('independent download jobs', () => {
  it('routes progress and cancellation to the originating process', async () => {
    const first = vi.fn(),
      second = vi.fn();
    const one = service.start(sender, request(), { queueItemId: 'one', onProgress: first });
    const two = service.start(sender, request(), { queueItemId: 'two', onProgress: second });
    expect(await service.start(sender, request())).toMatchObject({
      ok: false,
      error: { code: 'BUSY' }
    });
    jobs[0].stdout.write('cosmo-download|33%|4MiB/s|');
    jobs[0].stderr.write('another log message\n');
    jobs[0].stdout.write('00:02|33|100\n');
    expect(first).toHaveBeenLastCalledWith(expect.objectContaining({ percentage: 33 }));
    expect(second).toHaveBeenLastCalledWith(expect.objectContaining({ percentage: 0 }));
    service.cancel('two');
    expect(killProcessTree).toHaveBeenCalledExactlyOnceWith(jobs[1]);
    jobs[1].emit('close', 1);
    expect(await two).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(service.isActive()).toBe(true);
    jobs[0].finish();
    expect(await one).toMatchObject({ ok: true, data: { stage: 'completed' } });
    expect(service.isActive()).toBe(false);
  });

  it('preserves both files if concurrent jobs target the same name', async () => {
    const one = service.start(sender, request(), { queueItemId: 'one' });
    const two = service.start(sender, request(), { queueItemId: 'two' });
    jobs[1].finish('source.mp4', 'second');
    jobs[0].finish('source.mp4', 'first');
    expect((await Promise.all([one, two])).every((result) => result.ok)).toBe(true);
    expect(readFileSync(join(directory, 'Sample - One.mp4'), 'utf8')).toBe('second');
    expect(readFileSync(join(directory, 'Sample - One (1).mp4'), 'utf8')).toBe('first');
  });

  it('falls back to software encoding without repeating the download', async () => {
    const input = request();
    input.settings.gpuVideoEncoding = 'nvenc';
    input.exportSettings.videoBitrate = 8;
    input.metadata.duration = 100;
    const onProgress = vi.fn();
    const result = service.start(sender, input, { onProgress });
    jobs[0].stdout.write('cosmo-download|100%|NA|NA|100|100\n');
    jobs[0].finish();
    await vi.waitFor(() => expect(jobs).toHaveLength(2));
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ stage: 'processing', percentage: 0 })
    );
    jobs[1].stdout.write('out_time_ms=56000000\nprogress=continue\n');
    expect(onProgress.mock.lastCall?.[0].percentage).toBeCloseTo(56);
    expect(jobs[1].args).toContain('h264_nvenc');
    jobs[1].stderr.write('No compatible device found\n');
    jobs[1].emit('close', 1);
    await vi.waitFor(() => expect(jobs).toHaveLength(3));
    expect(jobs[2].args).toContain('libx264');
    expect(jobs[2].args).not.toContain('-hwaccel');
    jobs[2].stdout.write('out_time_ms=55000000\nprogress=continue\n');
    expect(onProgress.mock.lastCall?.[0].percentage).toBeCloseTo(56);
    jobs[2].finish('processed.mp4');
    expect(await result).toMatchObject({ ok: true, data: { stage: 'completed' } });
  });
});
