import { app, Notification, WebContents, webContents as allWebContents, shell } from 'electron';
import { ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'fs';
import { dirname, extname, join, parse } from 'path';
import { randomUUID } from 'crypto';
import { stripVTControlCharacters } from 'util';
import { IPC_CHANNELS } from '../../shared/ipc';
import type {
  AppSettings,
  AudioCodec,
  DownloadProgress,
  DownloadStartRequest,
  IpcResult,
  OutputFormat,
  VideoCodec
} from '../../shared/types';
import { downloadDirectory, formatFileName } from '../../shared/fileNaming';
import { isAudioOnlyFormat } from '../../shared/formatOptions';
import { selectVideoStreams } from '../../shared/sourceFormats';
import { formatTimecode, isTrimActive, normalizeTrimRange } from '../../shared/trim';
import type { NormalizedTrimRange } from '../../shared/trim';
import { APP_ICON } from '../appIdentity';
import { BinaryMissingError, BinaryService, type BinaryPaths } from './binaryService';
import { fetchThumbnailImage } from './thumbnailService';
import { createDownloadPlan } from './formatPlanner';
import { createUniquePath, sanitizeFilename } from './filename';
import { compactDownloadLogFile } from './logCompactionService';
import { createLogWriter } from './logWriter';
import {
  assertSelectedCodecs,
  hasExplicitCodecSelection,
  probeMediaFile,
  verifySelectedCodecs,
  type MediaProbeResult
} from './mediaProbe';
import {
  createYtdlpProgressParser,
  parseFfmpegProgressChunk,
  YTDLP_FORMATS_TEMPLATE,
  YTDLP_PROGRESS_TEMPLATE
} from './progressParser';
import { killProcessTree, spawnProcess } from '../utils/process';

type ActiveJob = {
  tempDir: string;
  logPath: string;
  children: Set<ChildProcessWithoutNullStreams>;
  cancelled: boolean;
  processingPercentage?: number;
  decorateProgress?: (progress: DownloadProgress) => DownloadProgress;
  onProgress?: (progress: DownloadProgress) => void;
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
  transcode: boolean;
};

function getAudioEncoder(codec: AudioCodec, outputFormat: OutputFormat): string {
  if (outputFormat === 'wav') return 'pcm_s16le';
  if (codec === 'mp3' || outputFormat === 'mp3') return 'libmp3lame';
  if (codec === 'opus') return 'libopus';
  if (codec === 'vorbis') return 'libvorbis';
  return 'aac';
}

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

function getVideoEncoder(
  codec: VideoCodec,
  outputFormat: OutputFormat,
  encoding: Encoding
): string {
  if (outputFormat === 'webm' && codec !== 'av1') codec = 'vp9';
  if (codec === 'prores') return 'prores_ks';
  const prefix = codec === 'h265' ? 'hevc' : codec === 'auto' ? 'h264' : codec;
  if (encoding === 'qsv' || encoding === 'vaapi') return `${prefix}_${encoding}`;
  if (codec !== 'vp9') {
    if (encoding === 'nvenc' || encoding === 'amf') return `${prefix}_${encoding}`;
    if (encoding === 'videotoolbox' && codec !== 'av1') return `${prefix}_videotoolbox`;
  }
  if (codec === 'av1') return 'libaom-av1';
  if (codec === 'vp9') return 'libvpx-vp9';
  if (codec === 'h265') return 'libx265';
  return 'libx264';
}

function appendVideoEncoderOptions(args: string[], encoder: string): void {
  if (encoder === 'libx264' || encoder === 'libx265') {
    args.push('-preset', 'veryfast');
  }

  if (encoder === 'libvpx-vp9') {
    args.push('-deadline', 'good', '-cpu-used', '4');
  }

  if (encoder === 'libaom-av1') {
    args.push('-cpu-used', '6');
  }
}

function findDownloadedFile(directory: string): string {
  const files = readdirSync(directory)
    .map((name) => join(directory, name))
    .filter((filePath) => {
      if (!existsSync(filePath) || filePath.endsWith('.part')) {
        return false;
      }

      return statSync(filePath).isFile();
    })
    .sort((a, b) => statSync(b).size - statSync(a).size);

  if (files.length === 0) {
    throw new Error('yt-dlp finished without producing an output file.');
  }

  return files[0];
}

function removeTempDir(tempDir: string): void {
  if (existsSync(tempDir)) {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function ensureDirectory(directory: string): void {
  mkdirSync(directory, { recursive: true });
}

function executableName(baseName: string): string {
  return process.platform === 'win32' ? `${baseName}.exe` : baseName;
}

function getYtDlpJsRuntimeArg(denoPath: string): string {
  return `deno:${denoPath}`;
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

export function getFfmpegTrimRange(request: DownloadStartRequest): NormalizedTrimRange | null {
  if (!isTrimActive(request.exportSettings, request.metadata.duration)) {
    return null;
  }

  return normalizeTrimRange(
    request.exportSettings.trimStartSeconds,
    request.exportSettings.trimEndSeconds,
    request.metadata.duration ?? 0
  );
}

function hasRequestedTrimWithoutDuration(request: DownloadStartRequest): boolean {
  return (
    (request.metadata.duration == null || request.metadata.duration <= 0) &&
    (request.exportSettings.trimStartSeconds > 0 || request.exportSettings.trimEndSeconds != null)
  );
}

function getTrimDurationSeconds(trimRange: NormalizedTrimRange | null): number | undefined {
  if (!trimRange) {
    return undefined;
  }

  return Math.max(0, trimRange.endSeconds - trimRange.startSeconds);
}

function appendFfmpegInputArgs(
  args: string[],
  request: DownloadStartRequest,
  inputPath: string,
  trimRange: NormalizedTrimRange | null,
  useHardwareAcceleration: boolean
): void {
  if (useHardwareAcceleration && request.settings.hardwareAcceleration) {
    args.push('-hwaccel', 'auto');
  }

  if (trimRange) {
    args.push('-ss', formatTimecode(trimRange.startSeconds));
  }

  args.push('-i', inputPath);

  const trimDuration = getTrimDurationSeconds(trimRange);
  if (trimDuration != null) {
    args.push('-t', formatTimecode(trimDuration));
  }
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

export function shouldTranscodeAfterSourceProbe(
  planNeedsFfmpegTranscode: boolean,
  request: DownloadStartRequest,
  probe: MediaProbeResult
): boolean {
  if (planNeedsFfmpegTranscode) {
    return true;
  }

  if (!hasExplicitCodecSelection(request.exportSettings)) {
    return false;
  }

  return !verifySelectedCodecs(request.exportSettings, probe).ok;
}

export function buildFfmpegTranscodeArgs(
  request: DownloadStartRequest,
  inputPath: string,
  outputPath: string,
  trimRange: NormalizedTrimRange | null = null,
  encoding: Encoding = request.settings.gpuVideoEncoding
): string[] {
  const args = ['-hide_banner', '-y'];
  const audioOnly = isAudioOnlyFormat(request.exportSettings.outputFormat);
  const videoEncoder = getVideoEncoder(
    request.exportSettings.videoCodec,
    request.exportSettings.outputFormat,
    encoding
  );
  const vaapi = !audioOnly && videoEncoder.endsWith('_vaapi');
  if (vaapi) args.push('-vaapi_device', '/dev/dri/renderD128');
  appendFfmpegInputArgs(args, request, inputPath, trimRange, !vaapi && encoding !== 'cpu');

  if (audioOnly) {
    args.push(
      '-vn',
      '-c:a',
      getAudioEncoder(request.exportSettings.audioCodec, request.exportSettings.outputFormat)
    );
  } else {
    args.push('-map', '0:v:0?', '-map', '0:a:0?');
    if (vaapi) args.push('-vf', 'format=nv12,hwupload');
    args.push('-c:v', videoEncoder);
    appendVideoEncoderOptions(args, videoEncoder);
    if (request.exportSettings.videoBitrate !== 'auto') {
      args.push('-b:v', `${request.exportSettings.videoBitrate}M`);
    }
    args.push(
      '-c:a',
      getAudioEncoder(request.exportSettings.audioCodec, request.exportSettings.outputFormat)
    );
  }

  if (request.exportSettings.audioBitrate !== 'auto') {
    args.push('-b:a', `${request.exportSettings.audioBitrate}k`);
  }

  if (
    request.exportSettings.frameRate !== 'auto' &&
    !isAudioOnlyFormat(request.exportSettings.outputFormat) &&
    selectVideoStreams(request.metadata, request.exportSettings).rateMode === 'convert'
  ) {
    args.push('-r', String(request.exportSettings.frameRate));
  }

  args.push('-progress', 'pipe:1', '-nostats', outputPath);
  return args;
}

export function buildFfmpegStreamCopyTrimArgs(
  request: DownloadStartRequest,
  inputPath: string,
  outputPath: string,
  trimRange: NormalizedTrimRange
): string[] {
  const args = ['-hide_banner', '-y'];
  appendFfmpegInputArgs(args, request, inputPath, trimRange, false);
  args.push(
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0?',
    '-c',
    'copy',
    '-avoid_negative_ts',
    'make_zero',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath
  );
  return args;
}

export function getYtDlpErrorMessage(stderr: string, exitCode: number | null): string {
  const output = stripVTControlCharacters(stderr).trim();
  // The full stderr is already in the log. Keep player warnings and traces out of the failure summary.
  const error = output.match(/^ERROR: .+$/gm)?.at(-1);
  return error || output || `yt-dlp exited with code ${exitCode}.`;
}

export function buildYtDlpArgs({
  tempDir,
  ffmpegDirectory,
  denoPath,
  request,
  plan
}: {
  tempDir: string;
  ffmpegDirectory: string;
  denoPath: string;
  request: DownloadStartRequest;
  plan: ReturnType<typeof createDownloadPlan>;
}): string[] {
  const args = [
    '--ignore-config',
    '--no-js-runtimes',
    '--js-runtimes',
    getYtDlpJsRuntimeArg(denoPath),
    '--no-playlist',
    '--print',
    YTDLP_FORMATS_TEMPLATE,
    '--no-simulate',
    '--no-quiet',
    '--newline',
    '--progress',
    '--progress-template',
    YTDLP_PROGRESS_TEMPLATE,
    '--ffmpeg-location',
    ffmpegDirectory,
    '-f',
    plan.formatSelector,
    '-o',
    join(tempDir, 'source.%(ext)s')
  ];

  if (plan.ytdlpMergeFormat != null) {
    args.push('--merge-output-format', plan.ytdlpMergeFormat);
  } else if (!isAudioOnlyFormat(request.exportSettings.outputFormat)) {
    args.push('--merge-output-format', 'mkv');
  }

  if (request.settings.cookiesBrowser !== 'none') {
    args.push('--cookies-from-browser', request.settings.cookiesBrowser);
  }

  const { speedLimitMbps, retryFailedDownloads } = request.settings;
  if (speedLimitMbps && Number.isFinite(speedLimitMbps) && speedLimitMbps > 0) {
    args.push('--limit-rate', String(Math.round(speedLimitMbps * 1_000_000)));
  }
  if (retryFailedDownloads != null) {
    // Let yt-dlp resume partial transfers and distinguish transient failures from permanent ones.
    const retries = String(retryFailedDownloads);
    args.push(
      '--retries',
      retries,
      '--fragment-retries',
      retries,
      '--extractor-retries',
      retries,
      '--retry-sleep',
      'http:exp=1:8',
      '--retry-sleep',
      'fragment:exp=1:8'
    );
  }

  args.push(request.metadata.url);

  return args;
}

export class DownloadService {
  // Standalone downloads use the undefined key and remain exclusive.
  private readonly jobs = new Map<string | undefined, ActiveJob>();

  constructor(
    private readonly binaryService: BinaryService,
    private readonly usePreferences = true
  ) {}

  isActive(): boolean {
    return this.jobs.size > 0;
  }

  cancel(itemId?: string): IpcResult<null> {
    const job = this.jobs.get(itemId);
    if (!job) {
      return { ok: true, data: null };
    }

    job.cancelled = true;
    for (const child of job.children) {
      killProcessTree(child);
    }

    return { ok: true, data: null };
  }

  async start(
    webContents: WebContents,
    request: DownloadStartRequest,
    options: DownloadStartOptions = {}
  ): Promise<IpcResult<DownloadProgress>> {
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

    if (!this.usePreferences) {
      request = {
        ...request,
        settings: {
          ...request.settings,
          speedLimitMbps: undefined,
          retryFailedDownloads: undefined,
          gpuVideoEncoding: undefined
        }
      };
    }

    const jobId = randomUUID();
    const tempDir = join(app.getPath('temp'), 'cosmo-downloader', jobId);
    const logDir = join(app.getPath('userData'), 'logs');
    const logPath = join(logDir, `${jobId}.log`);
    ensureDirectory(tempDir);
    ensureDirectory(logDir);

    const job: ActiveJob = {
      tempDir,
      logPath,
      children: new Set(),
      cancelled: false,
      decorateProgress: options.decorateProgress,
      onProgress: options.onProgress
    };

    const sendLogEvent = (channel: string, payload: unknown): void => {
      for (const contents of allWebContents.getAllWebContents()) {
        if (!contents.isDestroyed()) {
          contents.send(channel, payload);
        }
      }
    };
    const { append: appendLog, close: closeLog } = createLogWriter(logPath, (append) =>
      sendLogEvent(IPC_CHANNELS.logs.append, append)
    );
    job.appendLog = appendLog;
    this.jobs.set(queueItemId, job);
    const emit = (progress: DownloadProgress): void => {
      const progressWithLogPath = progress.logPath ? progress : { ...progress, logPath };
      const decorated = options.decorateProgress?.(progressWithLogPath) ?? progressWithLogPath;
      if (!webContents.isDestroyed()) {
        webContents.send(IPC_CHANNELS.download.progress, decorated);
        webContents.send(IPC_CHANNELS.download.state, decorated);
      }
      options.onProgress?.(decorated);
    };

    try {
      appendLog(
        `[${new Date().toISOString()}] Download started\nTitle: ${request.metadata.title}\nURL: ${request.metadata.webpageUrl ?? request.metadata.url}\nLog: ${logPath}\n\n`
      );
      const binaries = this.binaryService.getPaths();
      const plan = createDownloadPlan(request.metadata, request.exportSettings);
      const trimRange = getFfmpegTrimRange(request);
      const ffprobePath = hasExplicitCodecSelection(request.exportSettings)
        ? requireFfprobePath(binaries)
        : undefined;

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

      let needsFfmpegTranscode = plan.needsFfmpegTranscode;
      if (!needsFfmpegTranscode && ffprobePath) {
        const sourceProbe = await probeMediaFile(ffprobePath, sourceFile);
        needsFfmpegTranscode = shouldTranscodeAfterSourceProbe(
          plan.needsFfmpegTranscode,
          request,
          sourceProbe
        );
      }
      let output = sourceFile;
      if (needsFfmpegTranscode || trimRange) {
        if (job.cancelled) throw new Error('Download cancelled.');
        appendLog(`\n[${new Date().toISOString()}] Stage: processing\n`);
        emit({ stage: 'processing', stageLabel: 'Processing', percentage: 0 });
        output = join(tempDir, `processed.${plan.targetExtension}`);
        await this.runFfmpeg(job, binaries.ffmpeg, sourceFile, output, request, {
          trimRange,
          transcode: needsFfmpegTranscode
        });
        if (ffprobePath && !job.cancelled) {
          const processedProbe = await probeMediaFile(ffprobePath, output);
          assertSelectedCodecs(request.exportSettings, processedProbe, 'processed output');
        }
      }

      if (job.cancelled) throw new Error('Download cancelled.');
      // Select an unused name immediately before the synchronous move. Parallel
      // jobs targeting the same path cannot both claim it across an await.
      const destination = this.resolveDestination(request);
      ensureDirectory(dirname(destination));
      renameSync(output, destination);
      const progress = {
        stage: 'completed' as const,
        stageLabel: 'Completed',
        percentage: 100,
        outputPath: destination,
        logPath
      };
      appendLog(`[${new Date().toISOString()}] Download completed\nOutput: ${destination}\n`);
      emit(progress);
      if (!options.suppressNotification)
        void this.notifyCompleted(request.metadata.title, destination, request.metadata.thumbnail);
      return { ok: true, data: progress };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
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
      this.jobs.delete(queueItemId);
      await closeLog();
      try {
        if (compactDownloadLogFile(logPath)) sendLogEvent(IPC_CHANNELS.logs.reset, logPath);
      } catch {
        // Log compaction must not change the terminal download result.
      }
      removeTempDir(tempDir);
    }
  }

  private resolveDestination(request: DownloadStartRequest): string {
    const extension = request.exportSettings.outputFormat;

    const requestedPath = request.outputPath ?? request.exportSettings.savePath;
    if (requestedPath) {
      const parsed = parse(requestedPath);
      const outputExtension = extname(requestedPath).replace(/^\./, '') || extension;
      return createFinalDestinationPath(
        parsed.dir,
        parsed.name,
        outputExtension,
        request.settings.createFolderPerDownload
      );
    }

    const directory =
      (this.usePreferences
        ? downloadDirectory(request.settings)
        : request.settings.defaultDownloadLocation) || app.getPath('downloads');
    return createFinalDestinationPath(
      directory,
      this.usePreferences
        ? formatFileName(
            request.settings.fileNameTemplate ?? '{title}',
            request.metadata,
            request.exportSettings
          )
        : request.metadata.title,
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
      const stderrLines: string[] = [];
      const parseProgress = createYtdlpProgressParser();
      const buffers = { stdout: '', stderr: '' };
      const handleChunk = (channel: keyof typeof buffers, chunk: string): void => {
        const lines = (buffers[channel] + chunk).split(/\r?\n/);
        buffers[channel] = lines.pop() ?? '';

        for (const line of lines) {
          const parsed = parseProgress(line);
          if (parsed) {
            this.emitProgress(job, {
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
        job.appendLog?.(chunk);
        handleChunk('stdout', chunk);
      });
      child.stderr.on('data', (chunk: string) => {
        job.appendLog?.(chunk);
        stderrLines.push(chunk);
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
          reject(new Error(getYtDlpErrorMessage(stderrLines.join(''), exitCode)));
          return;
        }

        try {
          resolve(findDownloadedFile(job.tempDir));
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
    if (!options.transcode) {
      if (!options.trimRange) {
        throw new Error('FFmpeg stream-copy processing requires an active trim range.');
      }
      const args = buildFfmpegStreamCopyTrimArgs(request, inputPath, outputPath, options.trimRange);
      return this.executeFfmpeg(job, ffmpegPath, args, duration);
    }

    const encoding = isAudioOnlyFormat(request.exportSettings.outputFormat)
      ? 'cpu'
      : await selectEncoding(request.settings.gpuVideoEncoding);
    const args = buildFfmpegTranscodeArgs(
      request,
      inputPath,
      outputPath,
      options.trimRange,
      encoding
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
        'cpu'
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
      const stderrLines: string[] = [];
      let progressBuffer = '';

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        job.appendLog?.(chunk);
        const parsed = parseFfmpegProgressChunk(progressBuffer, chunk, progressDurationSeconds);
        progressBuffer = parsed.buffer;
        if (parsed.progress) {
          if (parsed.progress.percentage != null) {
            job.processingPercentage = Math.max(
              job.processingPercentage ?? 0,
              parsed.progress.percentage
            );
          }
          this.emitProgress(job, {
            stage: 'processing',
            stageLabel: 'Processing',
            ...parsed.progress,
            percentage: job.processingPercentage
          });
        }
      });
      child.stderr.on('data', (chunk: string) => {
        job.appendLog?.(chunk);
        stderrLines.push(chunk);
      });
      child.on('error', reject);
      child.on('close', (exitCode) => {
        job.children.delete(child);
        if (job.cancelled) {
          reject(new Error('Download cancelled.'));
          return;
        }

        if (exitCode !== 0) {
          reject(new Error(stderrLines.join('').trim() || `FFmpeg exited with code ${exitCode}.`));
          return;
        }

        resolve();
      });
    });
  }

  private emitProgress(job: ActiveJob, progress: DownloadProgress): void {
    const progressWithLogPath = progress.logPath ? progress : { ...progress, logPath: job.logPath };
    const decorated = job.decorateProgress?.(progressWithLogPath) ?? progressWithLogPath;
    job.onProgress?.(decorated);

    for (const contents of allWebContents.getAllWebContents()) {
      if (!contents.isDestroyed()) {
        contents.send(IPC_CHANNELS.download.progress, decorated);
        contents.send(IPC_CHANNELS.download.state, decorated);
      }
    }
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

    new Notification({
      title: 'Download complete',
      body: title,
      icon: thumbnailImage ?? APP_ICON,
      silent: false
    })
      .on('click', () => {
        shell.showItemInFolder(outputPath);
      })
      .show();
  }
}
