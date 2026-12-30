import { describe, expect, it } from 'vitest';
import { visibleQueueRows } from '@renderer/lib/queueWindow';

const items = Array.from({ length: 5000 }, (_, index) => ({ id: String(index) }));
const viewport = { first: 740, count: 10, height: 77 };
const movable = (): boolean => true;

describe('queue window', () => {
  it('keeps ordinary queues mounted without spacers', () => {
    expect(visibleQueueRows(items.slice(0, 8), viewport, movable)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7
    ]);
    expect(visibleQueueRows([], viewport, movable)).toEqual([]);
  });

  it.each([100, 500, 1000, 5000])(
    'bounds DOM rows without losing scroll extent at %i items',
    (length) => {
      for (const first of [0, Math.floor(length / 2), length - 8, length + 20]) {
        const rows = visibleQueueRows(items.slice(0, length), { ...viewport, first }, movable);
        expect(rows.length).toBeLessThan(40);
        expect(rows[0]).toBe(0);
        expect(rows.at(-1)).toBe(length - 1);
        expect(rows).toEqual([...new Set(rows)].sort((a, b) => a - b));
        const last = Math.min(length, first + viewport.count);
        for (let row = first; row < last; row++) expect(rows).toContain(row);
      }
    }
  );

  it('retains focus, tab neighbors and the nearest sortable neighbors across fixed rows', () => {
    const rows = visibleQueueRows(
      items,
      { ...viewport, focused: '140' },
      (index) => index <= 40 || index === 140 || index >= 300,
      '810',
      '650',
      '921'
    );
    expect(rows).toEqual(expect.arrayContaining([40, 139, 140, 141, 300, 650, 810, 921]));
  });

  it('includes row sources when several distant items move into the viewport together', () => {
    const rows = visibleQueueRows(
      items,
      viewport,
      movable,
      undefined,
      '7',
      '740',
      new Map([
        ['9', 740],
        ['1200', 741]
      ])
    );
    expect(rows).toEqual(expect.arrayContaining([7, 9, 740, 741, 1200]));
  });
});
