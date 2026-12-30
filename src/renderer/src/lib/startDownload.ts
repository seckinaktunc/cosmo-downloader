import type { AppSettings } from '@shared/types';
import { useDownloadStore } from '@renderer/stores/downloadStore';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import type { ResolvedExportSettingsTarget } from './exportSettingsResolver';
import { matchingQueueItem, startQueue } from './playlistQueue';
import { getSourceUrl } from './utils';

export async function startSelectedDownload(
  {
    metadata,
    target,
    exportSettings
  }: Pick<ResolvedExportSettingsTarget, 'metadata' | 'target' | 'exportSettings'>,
  settings: AppSettings
): Promise<void> {
  const [queueSaved, historySaved] = await Promise.all([
    useQueueStore.getState().flushExportSettingsSaves(),
    target?.type === 'history' ? useHistoryStore.getState().flushExportSettingsSaves() : true
  ]);
  if (!queueSaved || !historySaved) return;

  if (metadata) {
    const queue = useQueueStore.getState();
    const history = useHistoryStore.getState();
    const entry =
      target?.type === 'history'
        ? history.entries.find((candidate) => candidate.id === target.entryId)
        : undefined;
    if (target?.type === 'history' && !entry) return;
    const item = matchingQueueItem(
      queue.items,
      entry?.metadata ?? metadata,
      target?.type === 'queue' ? target.itemId : undefined,
      entry ?? { settings, exportSettings }
    );
    if (target?.type === 'queue' && !item) return;
    if (item && item.status !== 'completed') {
      if (item.status === 'failed' || item.status === 'cancelled') {
        if (!(await queue.retry(item.id))) return;
      }
    } else if (entry) {
      // The main process applies Ask, Skip or Allow to both insertion paths.
      if (!(await history.requeue(entry.id))) return;
    } else {
      const added = await queue.add(
        item?.metadata ?? metadata,
        item?.exportSettings ?? exportSettings,
        item?.settings ?? settings
      );
      if (!added) return;
      useDownloadStore.getState().trackPreviewDownload(added.id, getSourceUrl(metadata));
    }
  }
  await startQueue();
}
