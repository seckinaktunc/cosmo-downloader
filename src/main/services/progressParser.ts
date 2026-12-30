import { formatTimecode } from '../../shared/trim';
import type { DownloadProgress } from '../../shared/types';

const DOWNLOAD_PROGRESS_PREFIX = 'cosmo-download|';
const FORMATS_PREFIX = 'cosmo-formats|';

export function parseProgressNumber(value: string): number | undefined {
  const raw = value.replace('%', '').trim();
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : undefined;
}

function parseBytes(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'NA' || trimmed === 'None') {
    return undefined;
  }

  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseText(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed && trimmed !== 'NA' && trimmed !== 'None' ? trimmed : undefined;
}

type YtdlpReading = Pick<DownloadProgress, 'speed' | 'eta' | 'downloadedBytes' | 'totalBytes'> & {
  percentage?: number;
  formatId?: string;
  speedBytesPerSecond?: number;
};

export function parseYtdlpProgressLine(line: string): YtdlpReading | null {
  const trimmed = line.trim();
  const payload = trimmed.startsWith(DOWNLOAD_PROGRESS_PREFIX)
    ? trimmed.slice(DOWNLOAD_PROGRESS_PREFIX.length)
    : trimmed;

  const parts = payload.split('|');
  if (parts.length < 5) {
    return null;
  }

  const [
    percent = '',
    speed = '',
    eta = '',
    downloaded = '',
    total = '',
    formatId,
    bytesPerSecond = ''
  ] = parts;
  const downloadedBytes = parseBytes(downloaded);
  const totalBytes = parseBytes(total);
  let percentage = parseProgressNumber(percent);
  if (
    percentage == null &&
    !(trimmed.startsWith(DOWNLOAD_PROGRESS_PREFIX) && downloadedBytes != null)
  ) {
    return null;
  }
  // yt-dlp emits a placeholder zero on some chunked responses. A real
  // percentage can still be available without a byte count, e.g. fragments.
  if (totalBytes && totalBytes > 0) {
    if (percentage == null && downloadedBytes != null) {
      percentage = Math.min(100, (100 * downloadedBytes) / totalBytes);
    }
  } else if (percentage === 0) percentage = undefined;

  return {
    formatId,
    speedBytesPerSecond: parseBytes(bytesPerSecond),
    percentage,
    speed: parseText(speed),
    eta: parseText(eta),
    downloadedBytes,
    totalBytes
  };
}

type Stream = {
  id: string;
  size?: number;
  percentage?: number;
  downloaded?: number;
};

function selectedStreams(json: string): Stream[] {
  try {
    const formats: unknown = JSON.parse(json);
    if (!Array.isArray(formats) || formats.length < 2) return [];
    const streams: Stream[] = [];
    for (const format of formats) {
      if (typeof format?.format_id !== 'string') return [];
      const size = format.filesize ?? format.filesize_approx;
      streams.push({
        id: format.format_id,
        size: Number.isFinite(size) && size > 0 ? size : undefined,
        percentage: 0
      });
    }
    return streams;
  } catch {
    // Missing format metadata should never prevent a download.
    return [];
  }
}

// yt-dlp reports each selected stream from 0 to 100 independently. Keep the
// weights fixed for this job even when fragment size estimates change.
export function createYtdlpProgressParser(): (line: string) => Partial<DownloadProgress> | null {
  let streams: Stream[] = [];
  let totalSize: number | undefined;
  const single: Stream = { id: '', percentage: 0 };
  return (line) => {
    if (line.startsWith(FORMATS_PREFIX)) {
      streams = selectedStreams(line.slice(FORMATS_PREFIX.length));
      totalSize = streams.every((s) => s.size)
        ? streams.reduce((sum, s) => sum + (s.size ?? 0), 0)
        : undefined;
      return null;
    }
    const reading = parseYtdlpProgressLine(line);
    if (!reading) return null;
    const { formatId, speedBytesPerSecond, ...progress } = reading;
    const stream = streams.find((s) => s.id === formatId) ?? single;
    if (progress.downloadedBytes != null) {
      stream.downloaded = Math.max(stream.downloaded ?? 0, progress.downloadedBytes);
    }
    const percentage =
      progress.percentage ??
      (stream.size && stream.downloaded != null
        ? Math.min(100, (100 * stream.downloaded) / stream.size)
        : undefined);
    stream.percentage =
      percentage == null ? undefined : Math.max(stream.percentage ?? 0, percentage);
    if (stream === single) {
      return { ...progress, percentage: stream.percentage, downloadedBytes: stream.downloaded };
    }
    const downloadedBytes = streams.reduce((sum, s) => sum + (s.downloaded ?? 0), 0);
    if (streams.some((s) => s.percentage == null)) {
      return {
        ...progress,
        percentage: undefined,
        eta: undefined,
        totalBytes: totalSize,
        downloadedBytes
      };
    }
    const weighted = streams.reduce(
      (sum, s) => sum + (s.percentage ?? 0) * (totalSize ? (s.size ?? 0) : 1),
      0
    );
    const overall = weighted / (totalSize ?? streams.length);
    // A per-stream "00:00" does not mean the job is done. Use the remaining
    // share of all streams, or withhold ETA when sizes/rate are unknown.
    const seconds =
      totalSize && speedBytesPerSecond && speedBytesPerSecond > 0
        ? Math.ceil(((100 - overall) * totalSize) / (100 * speedBytesPerSecond))
        : undefined;
    return {
      ...progress,
      percentage: overall,
      eta:
        overall >= 100
          ? '00:00'
          : seconds && Number.isFinite(seconds)
            ? formatTimecode(seconds)
            : undefined,
      totalBytes: totalSize,
      downloadedBytes
    };
  };
}

export type FfmpegProgressParseResult = {
  buffer: string;
  progress?: Partial<DownloadProgress>;
};

export function parseFfmpegProgressChunk(
  buffer: string,
  chunk: string,
  durationSeconds?: number
): FfmpegProgressParseResult {
  // An FFmpeg progress record can arrive in several stdout chunks. Keep the
  // media time and the encoding speed together to estimate the remaining time.
  const records = (buffer + chunk).split(/^progress=(?:continue|end)\r?\n/m);
  const nextBuffer = records.pop() ?? '';
  const last = records.at(-1);
  if (!last) return { buffer: nextBuffer };

  const time = Number(/^out_time_ms=(\d+)$/m.exec(last)?.[1]) / 1_000_000;
  const speed = Number(/^speed=\s*([\d.]+)x\s*$/m.exec(last)?.[1]);
  if (!Number.isFinite(time) || !durationSeconds || durationSeconds <= 0) {
    return { buffer: nextBuffer, progress: { percentage: undefined } };
  }
  const seconds = Math.ceil(Math.max(0, durationSeconds - time) / speed);
  return {
    buffer: nextBuffer,
    progress: {
      percentage: Math.min(100, (time / durationSeconds) * 100),
      eta: Number.isFinite(seconds) ? formatTimecode(seconds) : undefined
    }
  };
}

export const YTDLP_FORMATS_TEMPLATE = `before_dl:${FORMATS_PREFIX}%(requested_formats.:.{format_id,filesize,filesize_approx})j`;
export const YTDLP_PROGRESS_TEMPLATE = `download:${DOWNLOAD_PROGRESS_PREFIX}%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(info.format_id)s|%(progress.speed)s`;
