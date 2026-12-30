import { useTranslation } from 'react-i18next';
import { cn } from '@renderer/lib/utils';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUpdateStore } from '@renderer/stores/updateStore';
import { updateSummary } from '@renderer/lib/updateSummary';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { Logo } from '../../ui/Logo';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { Progress } from '../../ui/Progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/Tooltip';

export function UpdateControls(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const environment = useSettingsStore((state) => state.environment);
  const { state, engine, engineAction, checkAll, updateAll, updatingAll, install } =
    useUpdateStore();
  const packaged = environment?.isPackaged === true;
  const downloading = state.status === 'downloading';
  const checking = state.status === 'checking' || engineAction === 'checking';
  const updating = updatingAll || downloading || engineAction === 'installing';
  const release = !packaged && state.status === 'available' && state.updateInfo?.version;
  const installable = (packaged && state.status === 'available') || engine?.status === 'available';
  const bundledUpdate = engine?.components?.some((component) => component.status === 'available');
  const summary = updateSummary(state, engine, environment, i18n);
  const showDetails = !checking && !updating && (state.status !== 'idle' || !!engine);

  function renderAction(): React.JSX.Element | null {
    const checkButton = (
      <Button
        variant="outline"
        icon="reload"
        label={t('updates.checkNow')}
        loading={checking}
        onClick={() => void checkAll()}
      />
    );
    if (checking) return checkButton;
    if (installable || updating) {
      return (
        <Button
          icon="download"
          label={t('preferences.engine.updateNow')}
          loading={updating}
          tooltip={t(
            packaged ? 'preferences.engine.updateAllHint' : 'preferences.engine.developmentHint'
          )}
          onClick={() => void updateAll(packaged)}
        />
      );
    }
    if (state.status === 'downloaded') return null;
    if (release) {
      return (
        <Button
          icon="external"
          label={t('preferences.engine.updateNow')}
          tooltip={t('preferences.engine.release')}
          onClick={() => void window.cosmo.updates.openReleasePage(release)}
        />
      );
    }
    if (bundledUpdate) {
      return (
        <Popover>
          <PopoverTrigger asChild>
            <Button icon="download" label={t('preferences.engine.updateNow')} />
          </PopoverTrigger>
          <PopoverContent className="w-72 space-y-3 p-3 text-sm">
            <p>{t('preferences.engine.bundled')}</p>
            {checkButton}
          </PopoverContent>
        </Popover>
      );
    }
    return checkButton;
  }

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-3 border-b p-4">
      <Logo size={36} />
      <div className="min-w-48 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <span className="font-semibold">{environment?.name ?? t('app.title')}</span>
          {environment?.version && (
            <Badge
              variant="outline"
              className="text-muted-foreground"
              label={`v${environment.version}`}
            />
          )}
          {release && installable && !checking && (
            <Button
              size="icon-xs"
              variant="ghost"
              icon="external"
              className="text-muted-foreground"
              aria-label={t('preferences.engine.release')}
              tooltip={t('preferences.engine.release')}
              onClick={() => void window.cosmo.updates.openReleasePage(release)}
            />
          )}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <p
              role="status"
              tabIndex={showDetails ? 0 : undefined}
              className={cn(
                'flex w-fit max-w-full items-center gap-1 text-xs select-text',
                showDetails && 'cursor-help',
                showDetails && summary.failed ? 'text-destructive' : 'text-muted-foreground'
              )}
            >
              {showDetails && summary.failed && (
                <Icon name="warning" className="size-3.5 shrink-0" aria-hidden="true" />
              )}
              {checking
                ? t('updates.status.checking')
                : updating && !downloading
                  ? t('preferences.engine.installing')
                  : summary.message}
            </p>
          </TooltipTrigger>
          {showDetails && (
            <TooltipContent
              side="bottom"
              align="start"
              sideOffset={6}
              className="max-w-sm flex-col items-stretch gap-2 p-3"
            >
              {summary.details.map(({ name, version, status, failed }) => (
                <div
                  key={name}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
                >
                  <span className="font-medium">
                    {name} <span className="font-normal tabular-nums">{version}</span>
                  </span>
                  <span
                    className={cn(
                      'wrap-anywhere',
                      failed ? 'text-destructive' : 'text-muted-foreground'
                    )}
                  >
                    {status}
                  </span>
                </div>
              ))}
              {!!engine?.components?.length && (
                <span className="border-t pt-2 text-muted-foreground">
                  {t('preferences.engine.bundled')}
                </span>
              )}
            </TooltipContent>
          )}
        </Tooltip>
        {downloading && (
          <Progress
            value={state.progress?.percent}
            shimmer
            className="h-1"
            aria-label={t('updates.download')}
          />
        )}
      </div>
      <div className="ms-auto flex max-w-full flex-wrap justify-end gap-2">
        {state.status === 'downloaded' && (
          <Button
            label={t('updates.restartNow')}
            disabled={checking || updating}
            onClick={() => void install()}
          />
        )}
        {renderAction()}
      </div>
    </header>
  );
}
