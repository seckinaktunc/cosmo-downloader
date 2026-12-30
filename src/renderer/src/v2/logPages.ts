import type { DownloadLogAppend, DownloadLogReadResult } from '../../../shared/types';
import { appendCompactedLogLines } from '../../../shared/logCompaction';

export type LogBlock = { id: number; lines: string[] };
export type LogPages = {
  blocks: LogBlock[];
  before: number;
  size: number;
  updatedAt?: string;
};

function splitLines(text: string): string[] {
  const lines = text.split(/\r\n?|\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

// Stable block IDs let Message Scroller anchor the first visible block during a prepend.
function blocksOf(lines: string[], firstId: number): LogBlock[] {
  const blocks: LogBlock[] = [];
  for (let i = 0; i < lines.length; i += 64) {
    blocks.push({ id: firstId + i, lines: lines.slice(i, i + 64) });
  }
  return blocks;
}

export function readLogPage(page: DownloadLogReadResult, current?: LogPages): LogPages {
  const lines = splitLines(page.content);
  const firstId = current ? (current.blocks[0]?.id ?? 0) - lines.length : 0;
  const blocks = blocksOf(lines, firstId);
  return {
    blocks: current ? [...blocks, ...current.blocks] : blocks,
    before: page.startOffset ?? 0,
    size: current?.size ?? page.size,
    updatedAt: current?.updatedAt ?? page.updatedAt
  };
}

export function appendLogPage(current: LogPages, event: DownloadLogAppend): LogPages {
  // The initial read may include some queued events. Byte offsets disambiguate writes
  // that arrived within the same millisecond.
  if (
    event.endOffset != null
      ? event.endOffset <= current.size
      : current.updatedAt && event.timestamp <= current.updatedAt
  )
    return current;
  const last = current.blocks.at(-1);
  const text = appendCompactedLogLines(last ? last.lines.join('\n') + '\n' : '', event.lines);
  return {
    ...current,
    blocks: [...current.blocks.slice(0, -1), ...blocksOf(splitLines(text), last?.id ?? 0)],
    size: event.endOffset ?? current.size
  };
}
