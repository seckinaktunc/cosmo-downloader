import type { AppSettings, DownloadHistoryEntry, SettingsUpdate } from '../../shared/types';

type Entry = Pick<DownloadHistoryEntry, 'id' | 'status' | 'createdAt'>;

// The same sorted, unfiltered records must be previewed and removed.
// Changes while a dialog is open invalidate its consent.
export async function confirmedHistoryRemoval(
  previous: AppSettings,
  update: SettingsUpdate,
  getEntries: () => Entry[],
  confirm: (settings: AppSettings, count: number) => Promise<boolean>,
  now = Date.now()
): Promise<string[] | null> {
  const limit = update.historyLimitItems;
  const age = update.historyRetentionDays;
  const lowerLimit = limit !== undefined && limit < previous.historyLimitItems;
  const shorter =
    age !== undefined &&
    age > 0 &&
    (!previous.historyRetentionDays || age < previous.historyRetentionDays);
  if (!lowerLimit && !shorter) return [];
  const candidates = (): string[] => {
    const ids: string[] = [];
    let kept = 0;
    for (const entry of getEntries()) {
      if (
        entry.status !== 'started' &&
        ((shorter && Date.parse(entry.createdAt) < now - age * 86400000) ||
          (lowerLimit && kept >= limit))
      )
        ids.push(entry.id);
      else kept++;
    }
    return ids;
  };
  const ids = candidates();
  if (ids.length === 0) return ids;
  if (!(await confirm(previous, ids.length))) return null;
  const latest = candidates();
  return latest.length === ids.length && latest.every((id, i) => id === ids[i]) ? ids : null;
}
