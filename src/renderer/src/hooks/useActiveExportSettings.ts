import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExportSettings } from '../../../shared/types';
import { resolveExportSettingsTarget } from '../lib/exportSettingsResolver';
import { useHistoryStore } from '../stores/historyStore';
import { useQueueStore } from '../stores/queueStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useUiStore } from '../stores/uiStore';
import { useVideoStore } from '../stores/videoStore';

export function useActiveExportSettings(): ReturnType<typeof resolveExportSettingsTarget> & {
  updateExportSettings: (update: Partial<ExportSettings>) => Promise<void>;
} {
  const { t } = useTranslation();
  const activeTarget = useUiStore((state) => state.activeExportTarget);
  const previewExportSettings = useUiStore((state) => state.previewExportSettings);
  const previewFolder = useSettingsStore((state) => state.settings?.createFolderPerDownload);
  const updatePreviewExportSettings = useUiStore((state) => state.updatePreviewExportSettings);
  const setLastEditableExportSettings = useUiStore((state) => state.setLastEditableExportSettings);
  const metadata = useVideoStore((state) => state.metadata);
  const queueItems = useQueueStore((state) => state.items);
  const updateQueueExportSettings = useQueueStore((state) => state.updateExportSettings);
  const historyEntries = useHistoryStore((state) => state.entries);
  const updateHistoryExportSettings = useHistoryStore((state) => state.updateExportSettings);

  const resolved = useMemo(
    () =>
      resolveExportSettingsTarget({
        activeTarget,
        previewMetadata: metadata,
        previewExportSettings,
        previewFolder,
        queueItems,
        historyEntries,
        labels: {
          queuedEditable: t('exportTarget.queuedEditable'),
          queuedReadOnly: t('exportTarget.queuedReadOnly'),
          historyReadOnly: t('exportTarget.historyReadOnly'),
          previewEditable: t('exportTarget.previewEditable'),
          unavailable: t('exportTarget.unavailable')
        }
      }),
    [activeTarget, historyEntries, metadata, previewExportSettings, previewFolder, queueItems, t]
  );

  const updateExportSettings = useCallback(
    async (update: Partial<ExportSettings>): Promise<void> => {
      if (!resolved.editable) {
        return;
      }

      const target = resolved.target;
      if (target?.type === 'queue') {
        const item = useQueueStore
          .getState()
          .items.find((candidate) => candidate.id === target.itemId);
        if (!item) {
          return;
        }

        const nextSettings = {
          ...item.exportSettings,
          ...update
        };
        setLastEditableExportSettings(nextSettings);
        await updateQueueExportSettings(item.id, nextSettings);
        return;
      }

      if (target?.type === 'history') {
        const entry = useHistoryStore
          .getState()
          .entries.find((candidate) => candidate.id === target.entryId);
        if (!entry) {
          return;
        }

        const nextSettings = {
          ...entry.exportSettings,
          ...update
        };
        setLastEditableExportSettings(nextSettings);
        await updateHistoryExportSettings(entry.id, nextSettings);
        return;
      }

      const nextSettings = updatePreviewExportSettings(update);
      setLastEditableExportSettings(nextSettings);
    },
    [
      resolved.editable,
      resolved.target,
      setLastEditableExportSettings,
      updateHistoryExportSettings,
      updatePreviewExportSettings,
      updateQueueExportSettings
    ]
  );

  return {
    ...resolved,
    updateExportSettings
  };
}
