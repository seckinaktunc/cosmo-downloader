import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@renderer/i18n';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadProgress, QueueItem } from '@shared/types';
import { summarizeTransfers, type ActiveTransfer } from '@renderer/lib/downloadProgress';
import DownloadButton from '@renderer/components/ui/DownloadButton';
import { DownloadProgressBar, TransferCard } from '@renderer/components/ui/DownloadProgressBar';
import { TooltipProvider } from '@renderer/components/ui/Tooltip';
import { useActiveTransfers } from '@renderer/hooks/useActiveTransfers';
import { useQueueStore } from '@renderer/stores/queueStore';

vi.mock('@renderer/hooks/useActiveTransfers', () => ({ useActiveTransfers: vi.fn() }));
vi.mock('@renderer/stores/queueStore', async (original) => {
  const { useQueueStore } = await original<typeof import('@renderer/stores/queueStore')>();
  return {
    useQueueStore: Object.assign(
      (select: (state: ReturnType<typeof useQueueStore.getState>) => unknown) =>
        select(useQueueStore.getState()),
      useQueueStore
    )
  };
});

function transfer(id: string, data: Partial<DownloadProgress>): ActiveTransfer {
  return { id, title: id, progress: { stage: 'downloading', stageLabel: 'Downloading', ...data } };
}
const first = transfer('One', { percentage: 20, totalBytes: 300, speed: '2MiB/s', eta: '00:42' });
const second = transfer('Two', {
  percentage: 80,
  totalBytes: 100,
  speed: '500 KB/s',
  eta: '01:00:04'
});

describe('active download summary', () => {
  beforeEach(() => {
    useQueueStore.setState(useQueueStore.getInitialState(), true);
    vi.mocked(useActiveTransfers).mockReturnValue([]);
  });

  it.each([false, true])(
    'shows a spinner only when the transfer fraction is unknown (compact=%s)',
    (compact) => {
      const active = transfer('queued', { downloadedBytes: 1024, speed: '2 MB/s' });
      vi.mocked(useActiveTransfers).mockReturnValue([active]);
      for (const html of [
        renderToStaticMarkup(<DownloadButton compact={compact} />),
        renderToStaticMarkup(<TransferCard transfer={active} compact={compact} />)
      ]) {
        expect(html).toContain('animate-spin');
        expect(html).toContain('motion-reduce:animate-none');
        expect(html).toContain('Downloading');
        expect(html).toContain('2.0 MB/s');
        expect(html).not.toContain('>0%<');
      }
      const bar = renderToStaticMarkup(<DownloadProgressBar />);
      expect(bar).toContain('data-state="indeterminate"');
      expect(bar).not.toContain('aria-valuenow');
      vi.mocked(useActiveTransfers).mockReturnValue([
        transfer('queued', {
          percentage: 0,
          downloadedBytes: 1,
          totalBytes: 100_000
        })
      ]);
      const known = renderToStaticMarkup(<DownloadButton compact={compact} />);
      expect(known).not.toContain('animate-spin');
      expect(known).toContain('>0%<');
    }
  );

  it.each([false, true])(
    'labels the initial wait without changing the controls (compact=%s)',
    (compact) => {
      const waiting = transfer('queued', { percentage: 0, downloadedBytes: 0 });
      waiting.title = '';
      vi.mocked(useActiveTransfers).mockReturnValue([waiting]);
      const button = renderToStaticMarkup(<DownloadButton compact={compact} />);
      expect(button).toContain('>Preparing...<');
      expect(button).toContain('aria-description="Preparing... 0% — MB/s · --:-- left"');
      expect(button).toContain('aria-label="Cancel download"');
      expect(renderToStaticMarkup(<DownloadProgressBar />)).toContain('aria-label="Preparing..."');
      expect(renderToStaticMarkup(<TransferCard transfer={waiting} compact={compact} />)).toContain(
        'Preparing...'
      );
      vi.mocked(useActiveTransfers).mockReturnValue([first]);
      expect(renderToStaticMarkup(<DownloadButton compact={compact} />)).toContain('>Downloading<');
    }
  );

  it('waits for the first active transfer and keeps individual stages independent', () => {
    const waiting = transfer('queued', {
      percentage: 0,
      totalBytes: 300,
      speed: 'Unknown',
      eta: '--:--'
    });
    expect(summarizeTransfers([waiting, { id: 'new', title: 'New' }]).stage).toBe('preparing');
    expect(summarizeTransfers([waiting, first]).stage).toBe('downloading');
    expect(
      summarizeTransfers([transfer('processing', { stage: 'processing', percentage: 0 })]).stage
    ).toBe('processing');
  });

  it.each([{ downloadedBytes: 1 }, { percentage: 0.01 }, { speed: '1 KiB/s' }, { eta: '00:30' }])(
    'leaves preparation on the first transfer signal %o',
    (reading) => {
      expect(summarizeTransfers([transfer('active', { percentage: 0, ...reading })]).stage).toBe(
        'downloading'
      );
    }
  );

  it('weights the active percentages by file size and adds speeds across different units', () => {
    expect(summarizeTransfers([first, second])).toEqual({
      stage: 'downloading',
      percentage: 35,
      speed: '2.6 MB/s',
      eta: '01:00:04'
    });
  });

  it('uses equal shares with unknown sizes and does not claim a finish time when one estimate is missing', () => {
    expect(
      summarizeTransfers([
        first,
        transfer('three', { percentage: 70, speed: 'Unknown', eta: 'Unknown' })
      ])
    ).toEqual({ stage: 'downloading', percentage: 45, speed: '2.1 MB/s', eta: undefined });
  });

  it('handles processing and parallel transfers in different stages', () => {
    const processing = transfer('Processing', {
      stage: 'processing',
      percentage: 14,
      eta: '00:00'
    });
    expect(summarizeTransfers([processing])).toEqual({
      stage: 'processing',
      percentage: 14,
      speed: undefined,
      eta: '00:00'
    });
    expect(summarizeTransfers([processing, first])).toMatchObject({
      stage: 'downloading',
      percentage: 17,
      eta: '00:42'
    });
  });

  it('shows progress for a single transfer without a hover card or queue counter', () => {
    useQueueStore.setState({ run: { position: 1, total: 1 } });
    vi.mocked(useActiveTransfers).mockReturnValue([first]);
    const html = renderToStaticMarkup(
      <React.Fragment>
        <DownloadButton />
        <DownloadProgressBar />
      </React.Fragment>
    );
    expect(html.match(/role="progressbar"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="One"');
    expect(html).toContain('aria-valuenow="20"');
    expect(html).toContain('shimmer');
    expect(html).not.toContain('data-slot="hover-card-trigger"');
    expect(html).not.toContain('data-slot="tooltip-trigger"');
    expect(html).toContain('aria-label="Cancel download"');
    expect(html).toContain('2.1 MB/s · 00:42 left');
    expect(html).not.toContain('1/1');
  });

  it.each([false, true])(
    'shows Start download as soon as there is no active work (compact=%s)',
    (compact) => {
      const html = renderToStaticMarkup(<DownloadButton compact={compact} />);
      expect(html).toContain('>Start download<');
      expect(html).not.toContain('Cancel');
      expect(renderToStaticMarkup(<DownloadProgressBar />)).not.toContain('shimmer');
    }
  );

  it.each([false, true])(
    'shows the queue position and combined progress in the same button (compact=%s)',
    (compact) => {
      useQueueStore.setState({ run: { position: 2, total: 5 } });
      vi.mocked(useActiveTransfers).mockReturnValue([first, second]);
      const html = renderToStaticMarkup(<DownloadButton compact={compact} />);
      expect(html).toContain('>2/5<');
      expect(html).toContain('class="font-bold">35%<');
      expect(html.match(/font-bold/g)).toHaveLength(1);
      expect(html).toContain('2.6 MB/s · 01:00:04 left');
      expect(html).toContain('aria-label="Cancel 2 downloads"');
      expect(html).toContain('aria-haspopup="dialog"');
      const bar = renderToStaticMarkup(
        <TooltipProvider>
          <DownloadProgressBar />
        </TooltipProvider>
      );
      expect(bar.match(/role="progressbar"/g)).toHaveLength(2);
      expect(bar.match(/data-slot="hover-card-trigger"/g)).toHaveLength(2);
      expect(bar).toContain('aria-label="One"');
      expect(bar).toContain('aria-label="Two"');
      expect(bar).toContain('width:20%');
      expect(bar).toContain('width:80%');
      expect(bar).toContain('--shimmer-color:color-mix(in_oklch,var(--primary)');
    }
  );

  it('keeps the secondary row while transfer estimates are unavailable', () => {
    vi.mocked(useActiveTransfers).mockReturnValue([transfer('Waiting', { percentage: 5 })]);
    const html = renderToStaticMarkup(<DownloadButton />);
    expect(html).toContain('>— MB/s · --:-- left<');
  });

  it.each([false, true])(
    'shows the individual media and replaces the date with current progress (compact=%s)',
    (compact) => {
      const item: QueueItem = {
        id: first.id,
        metadata: {
          requestId: first.id,
          title: 'Individual media',
          uploader: 'Example channel',
          url: 'https://example.org/video',
          thumbnail: 'https://example.org/cover.jpg',
          containers: [],
          videoCodecs: [],
          audioCodecs: [],
          fpsOptions: [],
          formats: []
        },
        status: 'active',
        exportSettings: { ...DEFAULT_EXPORT_SETTINGS, resolution: 1440 },
        settings: createDefaultSettings('/downloads'),
        createdAt: '2026-12-30T12:35:00Z',
        updatedAt: '2026-12-30T12:35:00Z',
        progress: { stage: 'downloading', stageLabel: 'Downloading', percentage: 5 }
      };
      const html = renderToStaticMarkup(
        <TooltipProvider>
          <TransferCard transfer={{ ...first, item }} compact={compact} />
        </TooltipProvider>
      );
      expect(html).toContain('Individual media');
      expect(html).toContain('Example channel');
      expect(html).toContain('Download thumbnail');
      expect(html).toContain('MP4 · 1440p');
      expect(html).toContain('Estimated size');
      expect(html).not.toContain('<time');
      expect(html).toContain('data-slot="transfer-progress"');
      expect(html).toContain('class="font-bold">20%');
      expect(html).toContain('aria-valuenow="20"');
      expect(html.match(/2\.1 MB\/s · 00:42 left/g)).toHaveLength(1);
    }
  );

  it('shows the live progress section alone if media metadata is unavailable', () => {
    const html = renderToStaticMarkup(
      <TransferCard transfer={transfer('queued', { percentage: 19 })} compact />
    );
    expect(html).toContain('aria-valuenow="19"');
    expect(html).toContain('--:-- left');
    expect(html).not.toContain('data-slot="thumbnail"');
  });
});
