import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadProgress } from '@shared/types';
import { parseTimecode } from '@shared/trim';
import {
  bytesPerSecond,
  summarizeTransfers,
  type ActiveTransfer
} from '@renderer/lib/downloadProgress';
import { TransferEstimates } from '@renderer/lib/transferEstimates';
import { activeTransfers } from '@renderer/hooks/useActiveTransfers';
import { useQueueStore } from '@renderer/stores/queueStore';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';

function transfer(id: string, fields: Partial<DownloadProgress>): ActiveTransfer {
  return {
    id,
    title: id,
    progress: { stage: 'downloading', stageLabel: 'Downloading', ...fields }
  };
}

describe('TransferEstimates', () => {
  let estimates: TransferEstimates;
  beforeEach(() => {
    estimates = new TransferEstimates();
  });

  function sample(
    now: number,
    fields: Partial<DownloadProgress>
  ): ReturnType<typeof summarizeTransfers> {
    return summarizeTransfers(estimates.update([transfer('a', fields)], now));
  }

  it('drops a placeholder zero on the first chunk with no total and restores measured progress', () => {
    sample(0, { percentage: 0 });
    expect(sample(100, { downloadedBytes: 100, speed: '3 MB/s' })).toMatchObject({
      percentage: undefined,
      stage: 'downloading',
      speed: '3.0 MB/s'
    });
    expect(
      sample(200, { percentage: 0, downloadedBytes: 101, totalBytes: 1_000_000 }).percentage
    ).toBe(0);
    expect(
      sample(300, { percentage: 50, downloadedBytes: 500_000, totalBytes: 1_000_000 }).percentage
    ).toBe(50);
    expect(sample(400, { downloadedBytes: 500_001 }).percentage).toBeUndefined();
    expect(sample(500, { percentage: 100 }).percentage).toBe(100);
    sample(600, { stage: 'processing', percentage: 0 });
    expect(sample(700, { stage: 'processing' }).percentage).toBeUndefined();
  });

  it('keeps mixed batches indeterminate without losing per-transfer percentages or rates', () => {
    const active = estimates.update(
      [
        transfer('a', { percentage: 50, speed: '1 MB/s' }),
        transfer('b', { downloadedBytes: 100, speed: '2 MB/s' })
      ],
      100
    );
    expect(summarizeTransfers(active)).toMatchObject({ percentage: undefined, speed: '3.0 MB/s' });
    expect(summarizeTransfers([active[0]]).percentage).toBe(50);
  });

  it('keeps percentages live and limits speed to two changes per second and ETA to one', () => {
    sample(0, { percentage: 1, speed: '10 MB/s', eta: '00:30' });
    const next = { speed: '20 MB/s', eta: '01:30' };
    expect(sample(499, { ...next, percentage: 23 })).toMatchObject({
      percentage: 23,
      speed: '10.0 MB/s',
      eta: '00:30'
    });
    const half = sample(500, { ...next, percentage: 24 });
    expect(half.speed).not.toBe('10.0 MB/s');
    expect(half.eta).toBe('00:30');
    expect(sample(999, { ...next, percentage: 25 })).toMatchObject({
      percentage: 25,
      speed: half.speed,
      eta: '00:30'
    });
    const full = sample(1000, { ...next, percentage: 26 });
    expect(full.eta).not.toBe('00:30');
    expect(full.eta).not.toBe('01:30');
  });

  it('damps repeated fragment spikes even with unstable readings from seconds to minutes', () => {
    sample(0, { speed: '5 MB/s', eta: '00:20' });
    for (let tick = 1; tick <= 50; tick++) {
      const high = tick % 2 === 0;
      const current = sample(tick * 100, {
        speed: high ? '700 MiB/s' : '3 KiB/s',
        eta: high ? '18:59' : '00:01'
      });
      const time = parseTimecode(current.eta ?? '');
      expect(time).toBeGreaterThan(10);
      expect(time).toBeLessThan(30);
      const rate = bytesPerSecond(current.speed);
      expect(rate).toBeGreaterThan(3_000_000);
      expect(rate).toBeLessThan(7_000_000);
    }
  });

  it('adapts to sustained changes after clipping isolated spikes', () => {
    sample(0, { speed: '300 KiB/s', eta: '00:02' });
    for (let time = 250; time <= 5000; time += 250) {
      sample(time, { speed: '24 MB/s', eta: '05:00' });
    }
    const settled = sample(5100, { speed: '24 MB/s', eta: '05:00' });
    expect(bytesPerSecond(settled.speed)).toBeGreaterThan(20_000_000);
    expect(parseTimecode(settled.eta ?? '')).toBeGreaterThan(200);
  });

  it('expires missing values individually and immediately accepts fresh measurements after a gap', () => {
    sample(0, { speed: '1 MiB/s', eta: '00:35' });
    expect(sample(1200, { speed: 'NA', eta: 'Unknown' })).toMatchObject({
      speed: '1.0 MB/s',
      eta: '00:35'
    });
    sample(1500, { speed: '1 MiB/s' });
    expect(sample(2200, {})).toMatchObject({ speed: '1.0 MB/s', eta: undefined });
    expect(sample(3600, {})).toMatchObject({ speed: undefined, eta: undefined });
    expect(sample(3650, { speed: '90 MB/s', eta: '00:04' })).toMatchObject({
      speed: '90.0 MB/s',
      eta: '00:04'
    });
  });

  it('keeps simultaneous transfers independent and does not treat timer ticks as fresh data', () => {
    const a = transfer('a', { percentage: 50, speed: '2 MB/s', eta: '00:30' });
    const b = transfer('b', { percentage: 10, speed: '6 MB/s', eta: '00:10' });
    const initial = estimates.update([a, b], 0);
    expect(summarizeTransfers(initial)).toMatchObject({
      percentage: 30,
      speed: '8.0 MB/s',
      eta: '00:30'
    });
    const gap = estimates.update([a, transfer('b', { percentage: 23 })], 900);
    expect(summarizeTransfers(gap)).toMatchObject({
      percentage: 36.5,
      speed: '8.0 MB/s',
      eta: '00:30'
    });
    const later = estimates.update([a, transfer('b', { speed: '7 MB/s', eta: '00:08' })], 2100);
    expect(later[0].progress).toMatchObject({ speed: undefined, eta: undefined, percentage: 50 });
    expect(later[1].progress?.speed).toBe('7.0 MB/s');
    expect(a.progress?.speed).toBe('2 MB/s');
  });

  it('holds the phase percentage across missing readings and stream restarts but resets for new attempts', () => {
    expect(sample(0, { percentage: 81, logPath: 'a.log', downloadedBytes: 8100 }).percentage).toBe(
      81
    );
    expect(sample(100, { percentage: 0, downloadedBytes: 0, logPath: 'a.log' }).percentage).toBe(
      81
    );
    expect(sample(200, { percentage: Number.NaN }).percentage).toBe(81);
    expect(sample(300, { logPath: 'a.log', percentage: 85 }).percentage).toBe(85);
    expect(sample(400, { logPath: 'a.log', stage: 'processing', percentage: 0 }).percentage).toBe(
      0
    );
    expect(sample(500, { stage: 'processing', percentage: 36 }).percentage).toBe(36);
    expect(sample(600, { stage: 'processing', percentage: 0 }).percentage).toBe(36);
    expect(sample(700, { stage: 'processing', logPath: 'b.log', percentage: 1 }).percentage).toBe(
      1
    );
  });

  it('keeps equal shares if a large transfer reports its size late', () => {
    const start = estimates.update(
      [transfer('a', { percentage: 90, totalBytes: 100 }), { id: 'b', title: 'b' }],
      0
    );
    expect(summarizeTransfers(start).percentage).toBe(45);
    const next = estimates.update(
      [
        transfer('b', { percentage: 10, totalBytes: 9000 }),
        transfer('a', { percentage: 92, totalBytes: 100 })
      ],
      500
    );
    expect(summarizeTransfers(next).percentage).toBe(51);
    expect(next.map((t) => t.progress?.percentage)).toEqual([10, 92]);
    expect(next[0].progress?.totalBytes).toBe(9000);
  });

  it('preserves initial weights when estimates change or a whole sample is missing', () => {
    const start = estimates.update(
      [
        transfer('a', { percentage: 90, totalBytes: 900 }),
        transfer('b', { percentage: 10, totalBytes: 100 })
      ],
      0
    );
    expect(summarizeTransfers(start).percentage).toBe(82);
    const later = estimates.update(
      [{ id: 'a', title: 'a' }, transfer('b', { percentage: 20, totalBytes: 9900 })],
      500
    );
    expect(summarizeTransfers(later).percentage).toBe(83);
    expect(later[0].progress?.percentage).toBe(90);
    const edited = estimates.update(
      [
        transfer('b', { percentage: 20, totalBytes: 300 }),
        transfer('c', { percentage: 0, totalBytes: 100 })
      ],
      600
    );
    expect(summarizeTransfers(edited).percentage).toBe(15);
  });

  it('counts processing transfers as downloaded until the whole group enters processing', () => {
    const start = estimates.update(
      [transfer('a', { percentage: 100 }), transfer('b', { percentage: 50 })],
      0
    );
    expect(summarizeTransfers(start).percentage).toBe(75);
    const next = estimates.update(
      [transfer('a', { stage: 'processing', percentage: 0 }), transfer('b', { percentage: 52 })],
      250
    );
    expect(summarizeTransfers(next)).toMatchObject({ stage: 'downloading', percentage: 76 });
    expect(summarizeTransfers([next[0]])).toMatchObject({ stage: 'processing', percentage: 0 });
    const last = estimates.update(
      [
        transfer('a', { stage: 'processing', percentage: 10 }),
        transfer('b', { stage: 'processing', percentage: 2 })
      ],
      750
    );
    expect(summarizeTransfers(last)).toMatchObject({ stage: 'processing', percentage: 6 });
  });

  it('resets on processing, stream restarts, fresh log files and reusing a previous queue ID', () => {
    const first = {
      speed: '8 MB/s',
      eta: '04:00',
      percentage: 90,
      downloadedBytes: 9_000,
      logPath: 'one.log'
    };
    sample(0, first);
    expect(
      sample(100, { ...first, percentage: 1, downloadedBytes: 100, speed: '2 MB/s', eta: '00:08' })
    ).toMatchObject({ speed: '2.0 MB/s', eta: '00:08' });
    expect(sample(150, { ...first, logPath: 'second.log' })).toMatchObject({
      speed: '8.0 MB/s',
      eta: '04:00'
    });
    expect(
      sample(200, { stage: 'processing', logPath: 'second.log', percentage: 51 })
    ).toMatchObject({ stage: 'processing', speed: undefined, eta: undefined });
    expect(
      sample(240, { stage: 'processing', logPath: 'second.log', percentage: 53, eta: '00:17' })
    ).toMatchObject({ eta: '00:17' });
    expect(
      sample(275, { stage: 'processing', logPath: 'second.log', percentage: 0 })
    ).toMatchObject({ eta: undefined });
    sample(300, first);
    expect(estimates.update([], 350)).toEqual([]);
    expect(sample(400, { logPath: 'one.log', percentage: 91 })).toMatchObject({
      eta: undefined,
      speed: undefined
    });
  });
});

it('shares one active clock between consumers and stops it while idle or detached', () => {
  vi.useFakeTimers();
  const before = useQueueStore.getState();
  const button = vi.fn();
  const card = vi.fn();
  const detachButton = activeTransfers.subscribe(button);
  const detachCard = activeTransfers.subscribe(card);
  const start = (): void =>
    useQueueStore.setState({
      items: [
        {
          id: 'first',
          status: 'active',
          metadata: {
            requestId: 'preview',
            url: 'https://example.invalid/1',
            title: 'First',
            containers: [],
            formats: [],
            videoCodecs: [],
            audioCodecs: [],
            fpsOptions: []
          },
          exportSettings: DEFAULT_EXPORT_SETTINGS,
          settings: createDefaultSettings('/downloads'),
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z'
        }
      ],
      progressById: {
        first: {
          stage: 'downloading',
          stageLabel: 'Downloading',
          speed: '10 MB/s',
          eta: '00:50',
          percentage: 10
        }
      }
    });
  try {
    expect(vi.getTimerCount()).toBe(0);
    start();
    expect(vi.getTimerCount()).toBe(1);
    expect(summarizeTransfers(activeTransfers.getSnapshot())).toMatchObject({
      speed: '10.0 MB/s',
      eta: '00:50',
      percentage: 10
    });
    vi.advanceTimersByTime(2000);
    expect(summarizeTransfers(activeTransfers.getSnapshot())).toMatchObject({
      speed: undefined,
      eta: undefined,
      percentage: 10
    });
    expect(button.mock.calls).toEqual(card.mock.calls);
    useQueueStore.setState({ items: [], progressById: {} });
    expect(activeTransfers.getSnapshot()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    start();
    detachButton();
    expect(vi.getTimerCount()).toBe(1);
    detachCard();
    expect(vi.getTimerCount()).toBe(0);
    expect(activeTransfers.getSnapshot()).toEqual([]);
  } finally {
    detachButton();
    detachCard();
    useQueueStore.setState(before, true);
    vi.useRealTimers();
  }
});
