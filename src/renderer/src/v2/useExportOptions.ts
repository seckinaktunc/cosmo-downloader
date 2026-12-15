import {
  exportOptions,
  sameExportOptions,
  type ExportOptions
} from '../../../shared/exportPreferences';
import { normalizeExportSettings } from '../components/v2/lib/exportSettings';
import { useActiveExportSettings } from '../hooks/useActiveExportSettings';
import { useUiStore } from '../stores/uiStore';
import { updateExportPreferences } from './exportPreferences';

export function useExportOptions(): ReturnType<typeof useActiveExportSettings> & {
  selectedOptions: ExportOptions;
  changeOptions: (change: Partial<ExportOptions>) => void;
} {
  const active = useActiveExportSettings();
  const lastUsed = useUiStore((state) => state.exportPreferences?.lastUsed);
  const preferred = { ...active.exportSettings, ...lastUsed };
  const exportSettings = active.metadata ? active.exportSettings : preferred;
  // A capped preview can still represent the chosen preset, even after editing another option.
  const selectedOptions =
    active.target?.type === 'preview' &&
    lastUsed &&
    sameExportOptions(normalizeExportSettings(preferred, active.metadata), exportSettings)
      ? lastUsed
      : exportOptions(exportSettings);

  function changeOptions(change: Partial<ExportOptions>): void {
    if (active.metadata && !active.editable) return;
    const next = { ...exportSettings, ...selectedOptions, ...change };
    updateExportPreferences({ lastUsed: exportOptions(normalizeExportSettings(next, null)) });
    if (active.editable)
      void active.updateExportSettings(normalizeExportSettings(next, active.metadata));
  }

  return { ...active, exportSettings, selectedOptions, changeOptions };
}
