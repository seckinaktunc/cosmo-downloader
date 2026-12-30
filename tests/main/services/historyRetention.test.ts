import { expect, it, vi } from 'vitest';
import { createDefaultSettings } from '@shared/defaults';
import { confirmedHistoryRemoval } from '@main/services/historyRetention';
const settings = { ...createDefaultSettings('/downloads'), historyLimitItems: 1000 };
const current = Date.now();
const entries = Array.from({ length: 600 }, (_, i) => ({
  id: String(i),
  status: i % 2 ? ('failed' as const) : ('completed' as const),
  createdAt: new Date(current - i * 86400000).toISOString()
}));
it('counts hidden records, confirms only actual losses, and cancels safely', async () => {
  const confirm = vi.fn(async () => false);
  const get = (): typeof entries => entries;
  expect(await confirmedHistoryRemoval(settings, { historyLimitItems: 800 }, get, confirm)).toEqual(
    []
  );
  expect(confirm).not.toHaveBeenCalled();
  expect(
    await confirmedHistoryRemoval(settings, { historyLimitItems: 500 }, get, confirm)
  ).toBeNull();
  expect(confirm).toHaveBeenCalledWith(settings, 100);
  confirm.mockResolvedValue(true);
  expect(await confirmedHistoryRemoval(settings, { historyLimitItems: 500 }, get, confirm)).toEqual(
    entries.slice(500).map((entry) => entry.id)
  );
});
it('compares the actual IDs after approval even when counts match', async () => {
  const changed = entries.slice();
  const confirm = vi.fn(async () => {
    changed[501] = { ...entries[501], id: 'replacement' };
    return true;
  });
  expect(
    await confirmedHistoryRemoval(settings, { historyLimitItems: 500 }, () => changed, confirm)
  ).toBeNull();
});
it('applies a single count to overlapping reductions and protects active downloads', async () => {
  const confirm = vi.fn(async () => true);
  const result = await confirmedHistoryRemoval(
    settings,
    { historyRetentionDays: 7, historyLimitItems: 5 },
    () => [...entries, { id: 'live', status: 'started', createdAt: entries[50].createdAt }],
    confirm,
    current
  );
  expect(result).toEqual(entries.slice(5).map((entry) => entry.id));
  expect(confirm).toHaveBeenCalledWith(settings, 595);
});
