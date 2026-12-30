import type { DownloadProgress } from '@shared/types';
import { formatTimecode, parseTimecode } from '@shared/trim';
import { bytesPerSecond, formatRate, type ActiveTransfer } from './downloadProgress';

export const SAMPLE_INTERVAL = 500;
const MAX_GAP = 2000;

// Combine all readings within a display interval. A single extreme value (e.g.
// a slow fragment) should not send an estimate from seconds to several minutes.
class Estimate {
  private current?: number;
  private published = 0;
  private received = 0;
  private sum = 0;
  private count = 0;
  private outlier?: { direction: number; since: number };

  constructor(private readonly countdown: boolean) {}

  update(value: number | undefined, now: number): number | undefined {
    if (now - this.received >= MAX_GAP) {
      this.current = undefined;
      this.outlier = undefined;
      this.sum = this.count = 0;
    }
    if (value != null && Number.isFinite(value)) {
      this.received = now;
      if (this.current == null) {
        this.published = now;
        this.current = value;
        return value;
      }
      const limit = Math.max(this.current * 0.75, this.countdown ? 4 : 1024);
      const delta = value - this.current;
      const direction = Math.sign(delta);
      if (Math.abs(delta) <= limit) this.outlier = undefined;
      else if (direction !== this.outlier?.direction) this.outlier = { direction, since: now };
      // A sustained rate change is real. Stop clipping after three sampling periods.
      this.sum +=
        this.outlier && now - this.outlier.since < 3 * SAMPLE_INTERVAL
          ? this.current + direction * limit
          : value;
      this.count++;
    }
    const elapsed = now - this.published;
    if (
      this.current != null &&
      this.count &&
      elapsed >= (this.countdown ? 1000 : SAMPLE_INTERVAL)
    ) {
      const expected = this.countdown ? Math.max(0, this.current - elapsed / 1000) : this.current;
      this.current = expected + (this.sum / this.count - expected) * 0.4;
      this.published = now;
      this.sum = this.count = 0;
    }
    return this.current;
  }
}

type Sample = {
  input: DownloadProgress;
  speed: Estimate;
  eta: Estimate;
  percentage?: number;
  logPath?: string;
};

function changedStream(last: DownloadProgress, next: DownloadProgress): boolean {
  return (
    last.stage !== next.stage ||
    (next.downloadedBytes != null &&
      last.downloadedBytes != null &&
      next.downloadedBytes < last.downloadedBytes) ||
    (next.percentage === 0 && (last.percentage ?? 0) > 0)
  );
}

export class TransferEstimates {
  private readonly samples = new Map<string, Sample>();
  private readonly weights = new Map<string, number>();

  update(transfers: ActiveTransfer[], now: number): ActiveTransfer[] {
    for (const id of this.samples.keys()) {
      if (!transfers.some((entry) => entry.id === id)) this.samples.delete(id);
    }
    const active = transfers.map((transfer) => {
      const { id } = transfer;
      let sample = this.samples.get(id);
      const progress = transfer.progress ?? sample?.input;
      if (!progress) return transfer;
      if (progress.logPath && sample?.logPath && progress.logPath !== sample.logPath) {
        sample = undefined;
        this.weights.clear();
      }
      // Timer ticks and other concurrent transfers can repeat the same input.
      // Only a fresh IPC event counts as an observation for this transfer.
      const fresh = sample?.input !== progress;
      if (!sample || changedStream(sample.input, progress)) {
        sample = {
          input: progress,
          speed: new Estimate(false),
          eta: new Estimate(true),
          logPath: sample?.logPath,
          // Restart speed and ETA for a new stream without losing progress within the phase.
          percentage: sample?.input.stage === progress.stage ? sample.percentage : undefined
        };
        this.samples.set(id, sample);
      }
      sample.logPath ??= progress.logPath;
      sample.input = progress;
      if (progress.percentage != null && Number.isFinite(progress.percentage)) {
        sample.percentage = Math.min(100, Math.max(sample.percentage ?? 0, progress.percentage));
      } else if (
        (progress.stage === 'downloading' &&
          (progress.downloadedBytes ?? 0) > 0 &&
          !progress.totalBytes) ||
        (progress.stage === 'processing' && sample.percentage === 0)
      ) {
        // A preparation zero or a completed first stream cannot describe an
        // ongoing transfer whose total is unavailable.
        sample.percentage = undefined;
      }
      const speed = sample.speed.update(
        fresh && progress.stage === 'downloading'
          ? bytesPerSecond(progress.speed) || undefined
          : undefined,
        now
      );
      const eta = sample.eta.update(
        fresh && progress.eta ? (parseTimecode(progress.eta) ?? undefined) : undefined,
        now
      );
      return {
        ...transfer,
        progress: {
          ...progress,
          percentage: sample.percentage,
          speed: speed == null ? undefined : formatRate(speed),
          eta: eta == null ? undefined : formatTimecode(Math.round(eta))
        }
      };
    });

    // Lock in byte weights (or equal shares) once progress starts. Late size
    // estimates must not change how much each transfer contributes mid-batch.
    if (active.length !== this.weights.size || active.some(({ id }) => !this.weights.has(id))) {
      this.weights.clear();
    }
    if (active.length < 2) return active;
    if (
      !this.weights.size &&
      active.some(({ progress }) => progress?.percentage || progress?.stage === 'processing')
    ) {
      const known = active.every(
        ({ progress }) => (progress?.totalBytes ?? 0) > 0 && progress?.percentage != null
      );
      for (const { id, progress } of active)
        this.weights.set(id, known ? (progress?.totalBytes ?? 1) : 1);
    }
    if (!this.weights.size) return active;
    const downloading = active.some(({ progress }) => progress?.stage !== 'processing');
    return active.map((transfer) => ({
      ...transfer,
      batch: {
        weight: this.weights.get(transfer.id) ?? 1,
        percentage:
          downloading && transfer.progress?.stage === 'processing'
            ? 100
            : transfer.progress?.percentage
      }
    }));
  }
}
