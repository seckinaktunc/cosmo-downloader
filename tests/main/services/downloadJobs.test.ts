import { EventEmitter } from 'events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { linkSync, renameSync } from 'node:fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { PassThrough } from 'stream';
import { Notification, shell, webContents, type WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadStartRequest, QueueProgressEvent } from '@shared/types';
import type { BinaryService } from '@main/services/binaryService';
import { QueueService } from '@main/services/queueService';
import { HistoryService } from '@main/services/historyService';
import { DownloadService } from '@main/services/downloadService';
import { captureProcess, killProcessTree, spawnProcess } from '@main/utils/process';
import { IPC_CHANNELS } from '@shared/ipc';

const shown = vi.hoisted(() => vi.fn());
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    app: { getPath: () => directory },
    Notification: class extends EventEmitter {
      static isSupported = vi.fn(() => false);
      show(): void {
        shown(this);
      }
    },
    shell: { showItemInFolder: vi.fn() },
    webContents: { getAllWebContents: vi.fn(() => []) }
  };
});

vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>();
  return { ...fs, linkSync: vi.fn(fs.linkSync), renameSync: vi.fn(fs.renameSync) };
});

vi.mock('@main/utils/process', () => ({
  spawnProcess: vi.fn(),
  captureProcess: vi.fn(),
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
    if (name.startsWith('source.')) {
      this.stdout.write('cosmo-out');
      this.stdout.write('put|' + JSON.stringify(join(this.cwd, name)) + '\n');
    }
    this.emit('close', 0);
  }
}

let directory: string;
let service: DownloadService;
const jobs: FakeChild[] = [];
const sender = { send: vi.fn(), isDestroyed: () => false } as unknown as WebContents;
const binaries = {
  getPaths: () => ({ ytdlp: 'yt-dlp', deno: 'deno', ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' })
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
  vi.mocked(captureProcess).mockResolvedValue({
    stdout: JSON.stringify({
      streams: [
        { codec_type: 'video', codec_name: 'h264' },
        { codec_type: 'audio', codec_name: 'aac' }
      ],
      format: { format_name: 'mov,mp4' }
    }),
    stderr: '',
    exitCode: 0
  });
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
    expect(sender.send).not.toHaveBeenCalled();
    expect(service.isActive()).toBe(false);
  });

  it('reveals the published file from a standalone notification after a name collision', async () => {
    vi.mocked(Notification.isSupported).mockReturnValueOnce(true);
    const input = request();
    input.outputPath = join(directory, 'Existing, sample.mp4');
    writeFileSync(input.outputPath, 'original');
    const task = service.start(sender, input);
    jobs[0].finish();
    const outputPath = join(directory, 'Existing, sample (1).mp4');
    expect(await task).toMatchObject({ ok: true, data: { outputPath } });
    expect(readFileSync(outputPath, 'utf8')).toBe('video');
    expect(shown).toHaveBeenCalledOnce();
    const notification = shown.mock.calls[0][0];
    notification.emit('close', { reason: 'timedOut' });
    expect(shell.showItemInFolder).not.toHaveBeenCalled();
    notification.emit('click');
    notification.emit('click');
    expect(shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(outputPath);
  });

  it('reports progress once via the callback without a renderer event', async () => {
    const onProgress = vi.fn();
    const task = service.start(sender, request(), { onProgress });
    jobs[0].stdout.write('cosmo-download|30%|4MiB/s|00:02|30|100\n');
    jobs[0].finish();
    expect((await task).ok).toBe(true);
    expect(sender.send).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledTimes(3);
    expect(onProgress).toHaveBeenNthCalledWith(2, expect.objectContaining({ percentage: 30 }));
  });

  it.each([undefined, 'queued'])(
    'drains %s downloads and rejects new work after shutdown',
    async (id) => {
      const task = service.start(sender, request(), { queueItemId: id });
      let closed = false;
      const shutdown = service.cancelAndWait().then(() => {
        closed = true;
      });
      expect(await service.start(sender, request(), { queueItemId: 'late' })).toMatchObject({
        ok: false,
        error: { code: 'CANCELLED' }
      });
      expect(closed).toBe(false);
      expect(killProcessTree).toHaveBeenCalledExactlyOnceWith(jobs[0]);
      jobs[0].emit('close', 1);
      await shutdown;
      expect(await task).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
      expect(existsSync(jobs[0].cwd)).toBe(false);
      expect(service.isActive()).toBe(false);
      expect((await service.start(sender, request())).ok).toBe(false);
    }
  );

  it.each(['remux', 'encode', 'cpu retry', 'fragment retry'])(
    'joins repeated shutdown during %s without notifying a destroyed sender',
    async (stage) => {
      const input = request();
      input.settings.retryFailedDownloads = 3;
      input.settings.gpuVideoEncoding = 'nvenc';
      if (stage === 'remux') input.exportSettings.outputFormat = 'mkv';
      else input.exportSettings.videoBitrate = 8;
      const closed = { isDestroyed: () => true, send: vi.fn() };
      const task = service.start(closed as unknown as WebContents, input);
      if (stage === 'fragment retry') {
        jobs[0].stderr.write('Retrying fragment 2 (1/3)...\n');
      } else {
        jobs[0].finish();
        await vi.waitFor(() => expect(jobs).toHaveLength(2));
        if (stage === 'cpu retry') {
          jobs[1].emit('close', 1);
          await vi.waitFor(() => expect(jobs).toHaveLength(3));
          expect(jobs[2].args).toContain('libx264');
        }
      }
      const child = jobs.at(-1)!;
      const stopped = vi.fn();
      const drained = Promise.all([service.cancelAndWait(), service.cancelAndWait()]).then(stopped);
      await Promise.resolve();
      expect(stopped).not.toHaveBeenCalled();
      expect(killProcessTree).toHaveBeenCalledExactlyOnceWith(child);
      child.emit('close', 1);
      await drained;
      expect(await task).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
      expect(existsSync(child.cwd)).toBe(false);
      expect(service.isActive()).toBe(false);
      expect(closed.send).not.toHaveBeenCalled();
    }
  );

  it('aborts an in-flight probe and prevents publication after cancellation', async () => {
    vi.mocked(captureProcess).mockImplementationOnce(
      (_command, _args, opts) =>
        new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const task = service.start(sender, request());
    jobs[0].finish();
    await vi.waitFor(() => expect(captureProcess).toHaveBeenCalled());
    service.cancel();
    expect(await task).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(existsSync(join(directory, 'Sample - One.mp4'))).toBe(false);
  });

  it('stages beside the destination and ignores larger leftover files even if logging is unavailable', async () => {
    writeFileSync(join(directory, 'logs'), 'not a directory');
    const destination = join(directory, 'other %folder', 'media.mp4');
    const task = service.start(sender, { ...request(), outputPath: destination });
    expect(dirname(jobs[0].cwd)).toBe(dirname(destination));
    writeFileSync(join(jobs[0].cwd, 'source.mkv'), 'this is a larger leftover');
    jobs[0].finish();
    expect((await task).ok).toBe(true);
    expect(readFileSync(destination, 'utf8')).toBe('video');
    expect(existsSync(jobs[0].cwd)).toBe(false);
  });

  it('returns a failure result if destination setup fails before spawning', async () => {
    const parent = join(directory, 'not-a-directory');
    writeFileSync(parent, 'existing');
    const result = await service.start(sender, {
      ...request(),
      outputPath: join(parent, 'out.mp4')
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    expect(readFileSync(parent, 'utf8')).toBe('existing');
    expect(service.isActive()).toBe(false);
    expect(jobs).toHaveLength(0);
  });

  it.each(['EXDEV', 'ENOSPC', 'EACCES'])(
    'keeps the destination clean on %s and safely retries publication',
    async (code) => {
      const input = request();
      const existing = join(directory, 'Sample - One.mp4');
      const destination = join(directory, 'Sample - One (1).mp4');
      writeFileSync(existing, 'original');
      const onProgress = vi.fn();
      vi.mocked(linkSync).mockImplementationOnce(() => {
        throw Object.assign(new Error('Links not supported'), { code: 'ENOTSUP' });
      });
      vi.mocked(renameSync).mockImplementationOnce(() => {
        throw Object.assign(new Error(code), { code });
      });
      const task = service.start(sender, input, { onProgress });
      jobs[0].finish();
      expect(await task).toMatchObject({
        ok: false,
        error: { code: 'PROCESS_FAILED', message: code }
      });
      expect(onProgress.mock.calls.map(([event]) => event.stage)).toEqual([
        'downloading',
        'failed'
      ]);
      expect(existsSync(jobs[0].cwd)).toBe(false);
      expect(existsSync(destination)).toBe(false);
      expect(shown).not.toHaveBeenCalled();
      const retry = service.start(sender, input);
      jobs[1].finish();
      expect(await retry).toMatchObject({ ok: true, data: { outputPath: destination } });
      expect(readFileSync(existing, 'utf8')).toBe('original');
      expect(readFileSync(destination, 'utf8')).toBe('video');
    }
  );

  it('does not publish an unexpected file on a zero exit without after_move', async () => {
    const task = service.start(sender, request());
    jobs[0].finish('unrelated.mp4');
    expect(await task).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    expect(captureProcess).not.toHaveBeenCalled();
  });

  it('does not publish an empty finalized file', async () => {
    const task = service.start(sender, request());
    jobs[0].finish('source.mp4', '');
    expect(await task).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } });
    expect(captureProcess).not.toHaveBeenCalled();
  });

  it('redacts private transfer URLs before sharing errors with queue and history', async () => {
    const onProgress = vi.fn();
    const task = service.start(sender, request(), { onProgress });
    jobs[0].stderr.write('ERROR: HTTP 403 for https://example.test/video?signature=sample\n');
    jobs[0].emit('close', 1);
    const result = await task;
    expect(result).toMatchObject({ ok: false, error: { message: 'ERROR: HTTP 403 for [URL]' } });
    expect(onProgress.mock.lastCall?.[0]).toMatchObject({
      stage: 'failed',
      message: 'ERROR: HTTP 403 for [URL]'
    });
  });

  it('publishes with the current format despite a stale saved path suffix', async () => {
    const req = request();
    req.exportSettings.savePath = join(directory, 'saved.mkv');
    const task = service.start(sender, req);
    jobs[0].finish();
    expect(await task).toMatchObject({
      ok: true,
      data: { outputPath: join(directory, 'saved.mp4') }
    });
    expect(existsSync(req.exportSettings.savePath)).toBe(false);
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

  it.each(['completed', 'failed', 'cancelled'] as const)(
    'emits exactly one %s delta after a queued remux settles',
    async (stage) => {
      const history = new HistoryService(join(directory, 'history.json'));
      const onProgress = vi.fn();
      const queue = new QueueService(service, history, join(directory, 'queue.json'), undefined, {
        onProgress
      });
      vi.mocked(webContents.getAllWebContents).mockReturnValue([sender]);
      try {
        const input = request();
        input.exportSettings.outputFormat = 'mkv';
        const destination = join(directory, 'Sample - One.mkv');
        const terminal = (): QueueProgressEvent[] =>
          vi
            .mocked(sender.send)
            .mock.calls.filter(([channel]) => channel === IPC_CHANNELS.queue.progress)
            .map(([, delta]) => delta as QueueProgressEvent)
            .filter((delta) => delta.progress?.stage === stage);
        await queue.add(input);
        const id = queue.getSnapshot().items[0].id;
        queue.start(sender);
        jobs[0].stdout.write(
          'cosmo-formats|[{"format_id":"v","filesize":300},{"format_id":"a","filesize":100}]\n'
        );
        jobs[0].stdout.write('cosmo-download|100%|20B/s|00:00|300|300|v|20\n');
        expect(onProgress.mock.lastCall?.[1]).toMatchObject({ percentage: 75, eta: '0:05' });
        jobs[0].stdout.write('cosmo-download|100%|10B/s|00:00|100|100|a|10\n');
        jobs[0].finish();
        await vi.waitFor(() => expect(jobs).toHaveLength(2));
        expect(jobs[1].args).toEqual(expect.arrayContaining(['-c:v', 'copy', '-c:a', 'copy']));
        expect(terminal()).toHaveLength(0);
        expect(history.get()[0].status).toBe('started');
        expect(existsSync(destination)).toBe(false);
        if (stage === 'cancelled') {
          queue.skipActive(id);
          expect(killProcessTree).toHaveBeenCalledExactlyOnceWith(jobs[1]);
          jobs[1].emit('close', 1);
        } else {
          // Even a zero exit is a failed remux if the result is still MP4.
          if (stage === 'completed')
            vi.mocked(captureProcess).mockResolvedValueOnce({
              stdout: JSON.stringify({
                streams: [
                  { codec_type: 'video', codec_name: 'h264' },
                  { codec_type: 'audio', codec_name: 'aac' }
                ],
                format: { format_name: 'matroska' }
              }),
              stderr: '',
              exitCode: 0
            });
          jobs[1].finish('processed.mkv');
        }
        await vi.waitFor(() => expect(queue.hasActiveItem()).toBe(false));
        expect(history.get()).toMatchObject([{ status: stage }]);
        expect(history.get()[0].outputPath).toBe(stage === 'completed' ? destination : undefined);
        expect(existsSync(destination)).toBe(stage === 'completed');
        expect(existsSync(jobs[0].cwd)).toBe(false);
        expect(terminal()).toMatchObject([
          { itemId: id, cleared: true, progress: { stage, queueIndex: 1, queueTotal: 1 } }
        ]);
        expect(terminal()[0].progress).toEqual(onProgress.mock.lastCall?.[1]);
        expect(onProgress.mock.calls.filter(([, p]) => p.stage === stage)).toHaveLength(1);
      } finally {
        vi.mocked(webContents.getAllWebContents).mockReturnValue([]);
        await queue.dispose();
        await history.dispose();
      }
    }
  );

  it('cancels during a hardware trim without retrying on CPU or publishing partial output', async () => {
    const input = request();
    input.settings.gpuVideoEncoding = 'nvenc';
    input.metadata.duration = 8;
    input.exportSettings.trimStartSeconds = 3;
    input.exportSettings.trimEndSeconds = 5;
    const onProgress = vi.fn();
    const task = service.start(sender, input, { onProgress });
    jobs[0].finish();
    await vi.waitFor(() => expect(jobs).toHaveLength(2));
    expect(jobs[1].args).toContain('h264_nvenc');
    jobs[1].stdout.write('out_time_ms=1000000\nprogress=continue\n');
    expect(onProgress.mock.lastCall?.[0]).toMatchObject({ stage: 'processing', percentage: 50 });
    writeFileSync(join(jobs[1].cwd, 'processed.mp4'), 'partial');
    service.cancel();
    expect(killProcessTree).toHaveBeenCalledExactlyOnceWith(jobs[1]);
    jobs[1].emit('close', 1);
    expect(await task).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(jobs).toHaveLength(2);
    expect(existsSync(jobs[1].cwd)).toBe(false);
    expect(existsSync(join(directory, 'Sample - One.mp4'))).toBe(false);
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
