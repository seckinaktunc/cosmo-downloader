import { describe, expect, it } from 'vitest';
import { formatPercent, formatTransferDetail } from '@renderer/lib/formatters';

describe('renderer formatters', () => {
  it('rounds percentages and bounds progress to the display range', () => {
    expect(formatPercent(42.4)).toBe('42%');
    expect(formatPercent(42.6)).toBe('43%');
    expect(formatPercent(-1)).toBe('0%');
    expect(formatPercent(101)).toBe('100%');
    expect(formatPercent(Number.NaN)).toBe('');
  });

  it('shows transferred bytes with total bytes', () => {
    expect(
      formatTransferDetail({
        stage: 'downloading',
        stageLabel: 'Downloading',
        downloadedBytes: 1024 * 1024,
        totalBytes: 2 * 1024 * 1024
      })
    ).toBe('1.0 MB of 2.0 MB');
  });

  it('avoids waiting text during active stages', () => {
    expect(formatTransferDetail({ stage: 'processing', stageLabel: 'Processing' })).toBe(
      'Processing media'
    );
  });
});
