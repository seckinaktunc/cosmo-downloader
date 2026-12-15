import { useUiStore } from '../stores/uiStore';
import { readExportPreferences, type ExportPreferences } from '../../../shared/exportPreferences';

export async function loadExportPreferences(): Promise<void> {
  const result = await window.cosmo.settings.getExportPreferences().catch(() => null);
  if (useUiStore.getState().exportPreferences) return;
  useUiStore.setState({
    exportPreferences: result?.ok ? result.data : readExportPreferences(null),
    exportPreferencesError: !result?.ok
  });
}

export function updateExportPreferences(change: Partial<ExportPreferences>): void {
  const current = useUiStore.getState().exportPreferences;
  if (!current) return;
  const next = { ...current, ...change };
  useUiStore.setState({ exportPreferences: next });
  void window.cosmo.settings
    .saveExportPreferences(next)
    .catch(() => null)
    .then((result) => {
      if (useUiStore.getState().exportPreferences === next)
        useUiStore.setState({ exportPreferencesError: !result?.ok });
    });
}
