// Each row has the same height. Keep several rows on either side for smooth
// scrolling and pin the tab stops at both ends, even after a scrollbar jump.
export const QUEUE_WINDOW_THRESHOLD = 64;
const OVERSCAN = 10;

export type QueueViewport = {
  first: number;
  count: number;
  height: number;
  focused?: string;
};

export function visibleQueueRows(
  items: { id: string }[],
  viewport: QueueViewport,
  canMove: (index: number) => boolean,
  current?: string,
  dragged?: string,
  over?: string,
  preview?: Map<string, number>
): number[] {
  const total = items.length;
  if (total <= QUEUE_WINDOW_THRESHOLD) return items.map((_, index) => index);
  const start = Math.max(0, Math.min(total - viewport.count, viewport.first) - OVERSCAN);
  const end = Math.min(total, start + viewport.count + OVERSCAN * 2);
  const rows = new Set([0, total - 1]);
  for (let index = start; index < end; index++) rows.add(index);
  // During a multi-row drag, a row that would otherwise be off-screen can
  // move into view. Retain both the input and preview ranges.
  if (preview)
    items.forEach(({ id }, index) => {
      const next = preview.get(id);
      if (next !== undefined && next >= start && next < end) rows.add(index);
    });
  const retainPending = (from: number, step: 1 | -1): void => {
    for (let i = from; i >= 0 && i < total; i += step) {
      if (!canMove(i)) continue;
      rows.add(i);
      break;
    }
  };
  // Native Tab/Shift+Tab and dnd-kit's arrow-key sensor need their adjacent
  // targets registered, even across a long run of non-movable rows.
  retainPending(start - 1, -1);
  retainPending(end, 1);
  for (const id of [current, viewport.focused, dragged, over]) {
    if (!id) continue;
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) continue;
    rows.add(index);
    if (index > 0) rows.add(index - 1);
    if (index + 1 < total) rows.add(index + 1);
    retainPending(index - 1, -1);
    retainPending(index + 1, 1);
  }
  return [...rows].sort((a, b) => a - b);
}
