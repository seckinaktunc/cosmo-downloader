import type { DownloadProgress, QueueItem } from '@shared/types';
import { parseTimecode } from '@shared/trim';
import { formatDuration } from './formatters';

export type ActiveTransfer = {
  id: string;
  title: string;
  item?: QueueItem;
  progress?: DownloadProgress;
  /** A transfer can finish its download before its peers and start processing. */
  batch?: { weight: number; percentage?: number };
};

// yt-dlp reports rates such as "1.2MiB/s" and "330KiB/s" in the same queue.
export function bytesPerSecond(speed?: string): number | undefined {
  const match = speed?.trim().match(/^([\d.]+)\s*([KMGT]?)(i?)B\/s$/i);
  if (!match || !Number.isFinite(Number(match[1]))) return;
  const unit = ['', 'K', 'M', 'G', 'T'].indexOf(match[2].toUpperCase());
  return Number(match[1]) * (match[3] ? 1024 : 1000) ** unit;
}

export function formatRate(bytes: number): string {
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s'];
  let index = 0;
  while (bytes >= 1000 && index < units.length - 1) {
    bytes /= 1000;
    index++;
  }
  return bytes.toFixed(index === 0 ? 0 : 1) + ' ' + units[index];
}

export type TransferStage = 'preparing' | 'downloading' | 'processing';

// The engine marks a job active before yt-dlp reports its first transfer.
// Even a few bytes count when the displayed percentage still rounds to 0%.
export function transferStage(progress?: DownloadProgress): TransferStage {
  if (progress?.stage === 'processing') return 'processing';
  if (!progress) return 'preparing';
  if (
    progress.stage === 'downloading' &&
    (progress.percentage ?? 0) <= 0 &&
    (progress.downloadedBytes ?? 0) <= 0 &&
    (bytesPerSecond(progress.speed) ?? 0) <= 0 &&
    (!progress.eta || parseTimecode(progress.eta) == null)
  )
    return 'preparing';
  return 'downloading';
}

export function summarizeTransfers(transfers: ActiveTransfer[]): {
  stage: TransferStage;
  percentage?: number;
  speed?: string;
  eta?: string;
} {
  let bytes = 0;
  let percent = 0;
  let weightedPercent = 0;
  let speed = 0;
  let longest = 0;
  let knownSizes = true;
  let knownTimes = true;
  let knownPercent = false;
  let indeterminate = false;
  let processing = true;
  let preparing = true;
  for (const transfer of transfers) {
    const { progress } = transfer;
    const stage = transferStage(progress);
    if (stage !== 'preparing') preparing = false;
    const batch = transfers.length > 1 ? transfer.batch : undefined;
    const size = batch?.weight ?? progress?.totalBytes;
    const value = batch?.percentage ?? progress?.percentage;
    const time = progress?.eta ? parseTimecode(progress.eta) : null;
    if (time == null) knownTimes = false;
    else longest = Math.max(longest, time);
    if (stage !== 'processing') {
      processing = false;
      speed += bytesPerSecond(progress?.speed) ?? 0;
    }
    if (value != null && Number.isFinite(value)) {
      knownPercent = true;
      percent += value;
    } else if (stage !== 'preparing') indeterminate = true;
    if (size && size > 0 && value != null && Number.isFinite(value)) {
      bytes += size;
      weightedPercent += value * size;
    } else knownSizes = false;
  }

  // Use one equal share per item if any transfer has an unknown size.
  return {
    stage: processing ? 'processing' : preparing ? 'preparing' : 'downloading',
    percentage:
      knownPercent && !indeterminate
        ? knownSizes
          ? weightedPercent / bytes
          : percent / transfers.length
        : undefined,
    speed: speed > 0 ? formatRate(speed) : undefined,
    eta: knownTimes && transfers.length ? (longest ? formatDuration(longest) : '00:00') : undefined
  };
}
