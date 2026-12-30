import { app, Notification, WebContents, webContents as allWebContents } from 'electron';
import { ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync } from 'fs';
import { dirname, join, parse } from 'path';
import { randomUUID } from 'crypto';
import { stripVTControlCharacters } from 'util';
import { IPC_CHANNELS } from '../../shared/ipc';
import type {
  AppSettings,
  DownloadProgress,
  DownloadStartRequest,
  IpcResult
} from '../../shared/types';
import { downloadDirectory, formatFileName } from '../../shared/fileNaming';
import { isAudioOnlyFormat } from '../../shared/formatOptions';
import {
  buildFfmpegTranscodeArgs,
  buildYtDlpArgs,
  getTrimDurationSeconds,
  getFfmpegTrimRange,
  hasRequestedTrimWithoutDuration
} from './downloadArguments';
import type { NormalizedTrimRange } from '../../shared/trim';
import { APP_ICON } from '../appIdentity';
import { BinaryMissingError, BinaryService, type BinaryPaths } from './binaryService';
import { showCompletionNotification } from './completionNotification';
import { fetchThumbnailImage } from './thumbnailService';
import {
  createDownloadPlan,
  assertRequiredStreams,
  planProcessing,
  matchesContainer,
  type ProcessingPlan
} from './formatPlanner';
import {
  createStagingDirectory,
  finalizedSource,
  OUTPUT_PREFIX,
  publishOutput,
  removeStagingDirectory
} from './downloadFiles';
import { createUniquePath, sanitizeFilename } from './filename';
import { compactDownloadLogFile } from './logCompactionService';
import { createLogWriter } from './logWriter';
import { redactLog } from './diagnostics';
import { assertSelectedCodecs, probeMediaFile } from './mediaProbe';
import { createYtdlpProgressParser, parseFfmpegProgressChunk } from './progressParser';
import { killProcessTree, spawnProcess } from '../utils/process';

type ActiveJob = {
  tempDir: string;
  children: Set<ChildProcessWithoutNullStreams>;
  controller: AbortController;
  done: Promise<void>;
  cancelled: boolean;
  processingPercentage?: number;
  emit: (progress: DownloadProgress) => void;
  appendLog?: (chunk: string) => void;
};

type DownloadStartOptions = {
  queueItemId?: string;
  suppressNotification?: boolean;
  decorateProgress?: (progress: DownloadProgress) => DownloadProgress;
  onProgress?: (progress: DownloadProgress) => void;
};

type FfmpegProcessingOptions = {
  trimRange: NormalizedTrimRange | null;
  processing: ProcessingPlan;
};

type Encoding = AppSettings['gpuVideoEncoding'];

async function selectEncoding(encoding: Encoding): Promise<Encoding> {
  if (encoding !== 'auto') return encoding;
  if (process.platform === 'darwin') return 'videotoolbox';

  // A compiled-in FFmpeg encoder alone does not indicate that its device exists.
  const info = (await app.getGPUInfo?.('basic').catch(() => undefined)) as
    { gpuDevice?: Array<{ vendorId: number }> } | undefined;
  const vendors = info?.gpuDevice?.map((device) => device.vendorId) ?? [];
  if (vendors.includes(0x10de)) return 'nvenc';
  if (process.platform === 'linux' && existsSync('/dev/dri/renderD128')) return 'vaapi';
  if (vendors.includes(0x8086)) return 'qsv';
  if (vendors.includes(0x1002)) return 'amf';
  return 'cpu';
}

function executableName(baseName: string): string {
  return process.platform === 'win32' ? `${baseName}.exe` : baseName;
}

function requireFfprobePath(binaries: BinaryPaths): string {
  if (binaries.ffprobe) {
    return binaries.ffprobe;
  }

  throw new BinaryMissingError(
    'ffprobe',
    join(dirname(binaries.ffmpeg), executableName('ffprobe'))
  );
}

export function createFinalDestinationPath(
  directory: string,
  filename: string,
  extension: string,
  createFolderPerDownload: boolean
): string {
  if (!createFolderPerDownload) {
    return createUniquePath(directory, filename, extension);
  }

  const safeFilename = sanitizeFilename(filename);
  const targetDirectory = join(directory, safeFilename);
  return createUniquePath(targetDirectory, safeFilename, extension);
}

export function getYtDlpErrorMessage(stderr: string, exitCode: number | null): string {
  const output = stripVTControlCharacters(stderr).trim();
  // The full stderr is already in the log. Keep player warnings and traces out of the failure summary.
  const error = output.match(/^ERROR: .+$/gm)?.at(-1);
  return error || output || `yt-dlp exited with code ${exitCode}.`;
}

export class DownloadService {
  // Standalone downloads use the undefined key and remain exclusive.
  private readonly jobs = new Map<string | undefined, ActiveJob>();
  private closing = false;

  constructor(private readonly binaryService: BinaryService) {}

  isActive(): boolean {
    return this.jobs.size > 0;
  }

  cancel(itemId?: string): IpcResult<null> {
    const job = this.jobs.get(itemId);
    if (!job) {
      return { ok: true, data: null };
    }

    if (job.cancelled) return { ok: true, data: null };
    job.cancelled = true;
    job.controller.abort();
    for (const child of job.children) {
      killProcessTree(child);
    }

    return { ok: true, data: null };
  }

  async cancelAndWait(): Promise<void> {
    this.closing = true;
    const active = Array.from(this.jobs.entries());
    for (const [id] of active) this.cancel(id);
    await Promise.all(active.map(([, job]) => job.done));
  }

  async start(
    webContents: WebContents,
    request: DownloadStartRequest,
    options: DownloadStartOptions = {}
  ): Promise<IpcResult<DownloadProgress>> {
    if (this.closing)
      return { ok: false, error: { code: 'CANCELLED', message: 'Application is closing.' } };
    if (request.metadata.playlist) {
      return {
        ok: false,
        error: { code: 'VALIDATION_ERROR', message: 'Select playlist entries to download.' }
      };
    }
    const { queueItemId } = options;
    if (
      this.jobs.has(queueItemId) ||
      this.jobs.has(undefined) ||
      (queueItemId == null && this.isActive())
    ) {
      return {
        ok: false,
        error: { code: 'BUSY', message: 'A download is already running.' }
      };
    }

    const logDir = join(app.getPath('userData'), 'logs');
    const logPath = join(logDir, `${randomUUID()}.log`);
    const emit = (progress: DownloadProgress): void => {
      const progressWithLogPath = progress.logPath ? progress : { ...progress, logPath };
      const decorated = options.decorateProgress?.(progressWithLogPath) ?? progressWithLogPath;
      // QueueService publishes its own item-scoped progress delta.
      if (queueItemId == null && !webContents.isDestroyed()) {
        webContents.send(IPC_CHANNELS.download.progress, decorated);
      }
      options.onProgress?.(decorated);
    };
    let finish!: () => void;
    const job: ActiveJob = {
      tempDir: '',
      done: new Promise<void>((resolve) => {
        finish = resolve;
      }),
      controller: new AbortController(),
      children: new Set(),
      cancelled: false,
      emit
    };

    const sendLogEvent = (channel: string, payload: unknown): void => {
      for (const contents of allWebContents.getAllWebContents()) {
        if (!contents.isDestroyed()) {
          contents.send(channel, payload);
        }
      }
    };
    let writer: ReturnType<typeof createLogWriter> | undefined;
    try {
      mkdirSync(logDir, { recursive: true });
      writer = createLogWriter(logPath, (append) => sendLogEvent(IPC_CHANNELS.logs.append, append));
    } catch {
      // A read-only profile should not prevent media export.
    }
    const appendLog = (chunk: string): void => writer?.append(chunk);
    job.appendLog = appendLog;
    this.jobs.set(queueItemId, job);

    try {
      appendLog(`[${new Date().toISOString()}] Download started\n`);
      const binaries = this.binaryService.getPaths();
      const plan = createDownloadPlan(request.metadata, request.exportSettings);
      const trimRange = getFfmpegTrimRange(request);
      const ffprobePath = requireFfprobePath(binaries);
      job.tempDir = createStagingDirectory(this.resolveDestination(request));

      if (!trimRange && hasRequestedTrimWithoutDuration(request)) {
        appendLog(`[${new Date().toISOString()}] Trim skipped: media duration unavailable.\n`);
      }

      appendLog(`[${new Date().toISOString()}] Stage: downloading\n`);
      emit({ stage: 'downloading', stageLabel: 'Downloading', percentage: 0 });
      const sourceFile = await this.runYtDlp(
        job,
        binaries.ytdlp,
        dirname(binaries.ffmpeg),
        binaries.deno,
        request,
        plan
      );

      if (job.cancelled) {
        throw new Error('Download cancelled.');
      }

      const { signal } = job.controller;
      const sourceProbe = await probeMediaFile(ffprobePath, sourceFile, signal);
      signal.throwIfAborted();
      assertRequiredStreams(request, sourceProbe);
      const processing = planProcessing(request, sourceFile, sourceProbe, !!trimRange);
      let output = sourceFile;
      if (processing.strategy !== 'direct') {
        appendLog(`\n[${new Date().toISOString()}] Stage: processing (${processing.strategy})\n`);
        emit({ stage: 'processing', stageLabel: 'Processing', percentage: 0 });
        output = join(job.tempDir, `processed.${request.exportSettings.outputFormat}`);
        await this.runFfmpeg(job, binaries.ffmpeg, sourceFile, output, request, {
          trimRange,
          processing
        });
        signal.throwIfAborted();
        const processedProbe = await probeMediaFile(ffprobePath, output, signal);
        assertRequiredStreams(request, processedProbe, sourceProbe);
        assertSelectedCodecs(request.exportSettings, processedProbe, 'processed output');
        if (!matchesContainer(output, processedProbe, request.exportSettings.outputFormat)) {
          throw new Error('FFmpeg produced an unexpected output container.');
        }
      }

      signal.throwIfAborted();
      // Resolve again at publication time in case a parallel job used this name.
      const destination = this.resolveDestination(request);
      publishOutput(output, destination);
      const progress = {
        stage: 'completed' as const,
        stageLabel: 'Completed',
        percentage: 100,
        outputPath: destination,
        logPath
      };
      appendLog(`[${new Date().toISOString()}] Download completed\n`);
      emit(progress);
      if (!options.suppressNotification)
        void this.notifyCompleted(
          request.metadata.title,
          destination,
          request.metadata.thumbnail
        ).catch(() => undefined);
      return { ok: true, data: progress };
    } catch (error) {
      const message = redactLog(error instanceof Error ? error.message : String(error));
      if (job.cancelled) {
        appendLog(`[${new Date().toISOString()}] Download cancelled.\n`);
        emit({ stage: 'cancelled', stageLabel: 'Cancelled', message: 'Download cancelled.' });
        return {
          ok: false,
          error: { code: 'CANCELLED', message: 'Download cancelled.', details: logPath }
        };
      }

      appendLog(`\nFailure:\n${message}\n`);
      emit({ stage: 'failed', stageLabel: 'Failed', message, logPath });

      if (error instanceof BinaryMissingError) {
        return { ok: false, error: { code: 'BINARY_MISSING', message, details: logPath } };
      }

      return { ok: false, error: { code: 'PROCESS_FAILED', message, details: logPath } };
    } finally {
      try {
        await removeStagingDirectory(job.tempDir);
      } catch {
        appendLog('Could not remove the temporary download folder.\n');
      }
      try {
        await writer?.close();
        if (writer && (await compactDownloadLogFile(logPath)))
          sendLogEvent(IPC_CHANNELS.logs.reset, logPath);
      } catch {
        // Diagnostic failures must not replace a completed or cancelled download.
      } finally {
        this.jobs.delete(queueItemId);
        finish();
      }
    }
  }

  private resolveDestination(request: DownloadStartRequest): string {
    const extension = request.exportSettings.outputFormat;

    const requestedPath = request.outputPath ?? request.exportSettings.savePath;
    if (requestedPath) {
      const parsed = parse(requestedPath);
      // A saved path can predate the latest format selection.
      const outputExtension = parsed.ext.toLowerCase() === '.' + extension ? parsed.ext : extension;
      return createFinalDestinationPath(
        parsed.dir,
        parsed.name,
        outputExtension,
        request.settings.createFolderPerDownload
      );
    }

    const directory = downloadDirectory(request.settings) || app.getPath('downloads');
    return createFinalDestinationPath(
      directory,
      formatFileName(
        request.settings.fileNameTemplate ?? '{title}',
        request.metadata,
        request.exportSettings
      ),
      extension,
      request.settings.createFolderPerDownload
    );
  }

  private runYtDlp(
    job: ActiveJob,
    ytdlpPath: string,
    ffmpegDirectory: string,
    denoPath: string,
    request: DownloadStartRequest,
    plan: ReturnType<typeof createDownloadPlan>
  ): Promise<string> {
    const args = buildYtDlpArgs({
      tempDir: job.tempDir,
      ffmpegDirectory,
      denoPath,
      request,
      plan
    });

    return new Promise((resolve, reject) => {
      job.appendLog?.(`[${new Date().toISOString()}] Process: yt-dlp\n\n`);
      const child = spawnProcess(ytdlpPath, args, {
        cwd: job.tempDir,
        detached: process.platform !== 'win32'
      });
      job.children.add(child);
      let stderrTail = '';
      const parseProgress = createYtdlpProgressParser();
      let finalizedPath: string | undefined;
      const buffers = { stdout: '', stderr: '' };
      const handleChunk = (channel: keyof typeof buffers, chunk: string): void => {
        const lines = (buffers[channel] + chunk).split(/\r?\n/);
        buffers[channel] = (lines.pop() ?? '').slice(-65536);

        for (const line of lines) {
          if (channel === 'stdout' && line.startsWith(OUTPUT_PREFIX)) {
            finalizedPath = line.slice(OUTPUT_PREFIX.length);
            continue;
          }
          if (channel === 'stdout' && !line.startsWith('cosmo-formats|'))
            job.appendLog?.(line + '\n');
          const parsed = parseProgress(line);
          if (parsed) {
            job.emit({
              stage: 'downloading',
              stageLabel: 'Downloading',
              ...parsed
            });
          }
        }
      };

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        handleChunk('stdout', chunk);
      });
      child.stderr.on('data', (chunk: string) => {
        job.appendLog?.(chunk);
        stderrTail = (stderrTail + chunk).slice(-32768);
        handleChunk('stderr', chunk);
      });
      child.on('error', (error) => {
        job.children.delete(child);
        reject(error);
      });
      child.on('close', (exitCode) => {
        job.children.delete(child);
        if (job.cancelled) {
          reject(new Error('Download cancelled.'));
          return;
        }

        if (exitCode !== 0) {
          reject(new Error(getYtDlpErrorMessage(stderrTail, exitCode)));
          return;
        }

        try {
          if (buffers.stdout) handleChunk('stdout', '\n');
          resolve(finalizedSource(job.tempDir, finalizedPath));
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  private async runFfmpeg(
    job: ActiveJob,
    ffmpegPath: string,
    inputPath: string,
    outputPath: string,
    request: DownloadStartRequest,
    options: FfmpegProcessingOptions
  ): Promise<void> {
    const duration = getTrimDurationSeconds(options.trimRange) ?? request.metadata.duration;
    const encoding =
      isAudioOnlyFormat(request.exportSettings.outputFormat) || options.processing.copyVideo
        ? 'cpu'
        : await selectEncoding(request.settings.gpuVideoEncoding);
    const args = buildFfmpegTranscodeArgs(
      request,
      inputPath,
      outputPath,
      options.trimRange,
      encoding,
      options.processing
    );
    const encoderIndex = args.indexOf('-c:v');
    const encoder = encoderIndex >= 0 ? args[encoderIndex + 1] : undefined;
    if (job.cancelled) throw new Error('Download cancelled.');
    try {
      await this.executeFfmpeg(job, ffmpegPath, args, duration);
    } catch (error) {
      if (job.cancelled || !encoding || !encoder?.endsWith(`_${encoding}`)) throw error;
      job.appendLog?.(`\n${encoder} failed. Retrying with CPU encoding.\n`);
      const fallback = buildFfmpegTranscodeArgs(
        request,
        inputPath,
        outputPath,
        options.trimRange,
        'cpu',
        options.processing
      );
      await this.executeFfmpeg(job, ffmpegPath, fallback, duration);
    }
  }

  private executeFfmpeg(
    job: ActiveJob,
    ffmpegPath: string,
    args: string[],
    progressDurationSeconds?: number
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      job.appendLog?.(`\n[${new Date().toISOString()}] Process: ffmpeg\n\n`);
      const child = spawnProcess(ffmpegPath, args, {
        cwd: job.tempDir,
        detached: process.platform !== 'win32'
      });
      job.children.add(child);
      let stderrTail = '';
      let progressBuffer = '';

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        job.appendLog?.(chunk);
        const parsed = parseFfmpegProgressChunk(progressBuffer, chunk, progressDurationSeconds);
        progressBuffer = parsed.buffer.slice(-65536);
        if (parsed.progress) {
          if (parsed.progress.percentage != null) {
            job.processingPercentage = Math.max(
              job.processingPercentage ?? 0,
              parsed.progress.percentage
            );
          }
          job.emit({
            stage: 'processing',
            stageLabel: 'Processing',
            ...parsed.progress,
            percentage: job.processingPercentage
          });
        }
      });
      child.stderr.on('data', (chunk: string) => {
        job.appendLog?.(chunk);
        stderrTail = (stderrTail + chunk).slice(-32768);
      });
      child.on('error', reject);
      child.on('close', (exitCode) => {
        job.children.delete(child);
        if (job.cancelled) {
          reject(new Error('Download cancelled.'));
          return;
        }

        if (exitCode !== 0) {
          reject(new Error(stderrTail.trim() || `FFmpeg exited with code ${exitCode}.`));
          return;
        }

        resolve();
      });
    });
  }

  private async notifyCompleted(
    title: string,
    outputPath: string,
    thumbnailUrl: string | undefined
  ): Promise<void> {
    if (!Notification.isSupported()) {
      return;
    }

    const thumbnailImage = await fetchThumbnailImage(thumbnailUrl);
    if (this.closing) return;

    const notification = new Notification({
      title: 'Download complete',
      body: title,
      icon: thumbnailImage ?? APP_ICON,
      silent: false
    });
    showCompletionNotification(notification, outputPath);
  }
}
