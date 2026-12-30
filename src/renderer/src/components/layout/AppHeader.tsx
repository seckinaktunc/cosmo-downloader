import { Button } from '@renderer/components/ui/Button';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { cn } from 'cn';
import { SearchBar } from '../search/SearchBar';
import { useTranslation } from 'react-i18next';

export default function AppHeader(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const updateSettings = useSettingsStore((state) => state.update);
  const environment = useSettingsStore((state) => state.environment);
  const isMac = environment?.platform === 'darwin';
  const isWindows = environment?.platform === 'win32';
  const compactMode = settings?.compactMode ?? false;

  const toggleAlwaysOnTop = async (): Promise<void> => {
    if (!settings) return;

    const alwaysOnTop = !settings.alwaysOnTop;
    const result = await window.cosmo.window.setAlwaysOnTop(alwaysOnTop);
    if (result.ok) await updateSettings({ alwaysOnTop });
  };

  const toggleCompactMode = async (): Promise<void> => {
    if (!settings) return;
    const compactMode = !settings.compactMode;
    await updateSettings({ compactMode });
  };

  return (
    <header
      className={cn(
        'grid h-16 grid-cols-[1fr_3fr_1fr] items-center p-2 [-webkit-app-region:drag]',
        // Without native caption events, let the first click reach the focused input's document.
        !isWindows && 'has-[input:focus]:[-webkit-app-region:no-drag]'
      )}
      aria-label={t('actions.titleBar')}
    >
      <div
        className={cn(
          'row-start-1 flex items-center text-muted-foreground',
          compactMode && isMac ? 'col-start-3' : 'col-start-1',
          isMac && 'flex-row-reverse'
        )}
      >
        <Button
          icon={settings?.alwaysOnTop ? 'pinFilled' : 'pin'}
          size="icon"
          variant="ghost"
          tooltip={t('actions.pin')}
          aria-label={t('actions.pin')}
          aria-pressed={settings?.alwaysOnTop ?? false}
          onClick={() => void toggleAlwaysOnTop()}
          className="[-webkit-app-region:no-drag]"
        />
        <Button
          icon={settings?.compactMode ? 'expanded' : 'compact'}
          size="icon"
          variant="ghost"
          tooltip={t('actions.compactMode')}
          aria-label={t('actions.compactMode')}
          aria-pressed={settings?.compactMode ?? false}
          disabled={!settings}
          onClick={() => void toggleCompactMode()}
          className="[-webkit-app-region:no-drag]"
        />
      </div>
      <div className="col-start-2 row-start-1 flex h-full min-w-0">
        <SearchBar isWindows={isWindows} />
      </div>
    </header>
  );
}
