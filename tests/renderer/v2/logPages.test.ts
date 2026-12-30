import { describe, expect, it } from 'vitest';
import { appendLogPage, readLogPage, type LogPages } from '@renderer/v2/logPages';
import type { DownloadLogReadResult } from '@shared/types';

const logPath = 'example.log';
const timestamp = '2026-12-30T00:00:00Z';

function page(content: string, startOffset = 0): DownloadLogReadResult {
  const bytesRead = Buffer.byteLength(content);
  return {
    content,
    startOffset,
    bytesRead,
    size: startOffset + bytesRead,
    logPath,
    updatedAt: timestamp,
    truncated: startOffset > 0
  };
}

function lines(pages: LogPages): string[] {
  return pages.blocks.flatMap((block) => block.lines);
}

describe('V2 log pages', () => {
  it('preserves whitespace, blank rows and long lines across older pages', () => {
    const long = 'log'.repeat(100_000);
    const first = page('  one  \r\n\n');
    const middle = page(long + '\r', first.size);
    const latest = readLogPage(page('last', middle.size));
    const all = readLogPage(first, readLogPage(middle, latest));
    expect(lines(all)).toEqual(['  one  ', '', long, 'last']);
    expect(all.before).toBe(0);
    expect(all.blocks.at(-1)).toBe(latest.blocks[0]);
    expect(all.size).toBe(latest.size);
    expect(lines(readLogPage(page('')))).toEqual([]);
  });

  it('keeps live lines once even when a page read overlaps several appends', () => {
    const recent = readLogPage(page('two\n', 4));
    const event = { logPath, timestamp, lines: ['two'], endOffset: 8 };
    expect(appendLogPage(recent, event)).toBe(recent);
    const next = { ...event, lines: ['three'], endOffset: 14 };
    const all = readLogPage(page('one\n'), appendLogPage(recent, next));
    expect(lines(appendLogPage(all, next))).toEqual(['one', 'two', 'three']);
    expect(all.size).toBe(14);
  });

  it('keeps stable, unique block identifiers when loading rows in both directions', () => {
    const text = 'line\n'.repeat(95);
    const current = readLogPage(page(text, text.length));
    const first = current.blocks[0];
    const older = readLogPage(page(text), current);
    const all = appendLogPage(older, {
      logPath,
      timestamp,
      lines: Array(170).fill('next'),
      endOffset: 1800
    });
    expect(lines(all)).toHaveLength(360);
    expect(all.blocks).toContain(first);
    expect(new Set(all.blocks.map((block) => block.id)).size).toBe(all.blocks.length);
  });

  it('updates live progress in place without discarding earlier lines', () => {
    const current = readLogPage(page('before\ncosmo-download|50%\n'));
    const next = appendLogPage(current, {
      logPath,
      timestamp,
      lines: ['cosmo-download|60%', 'cosmo-download|70%'],
      endOffset: 64
    });
    expect(lines(next)).toEqual(['before', 'cosmo-download|70%']);
  });
});
