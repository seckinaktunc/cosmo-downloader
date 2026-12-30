import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from '@renderer/lib/formatters';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useSearchStore } from '@renderer/stores/searchStore';
import { Button } from '../../ui/Button';
import { ButtonGroup } from '../../ui/ButtonGroup';
import { ConfirmClearButton } from '../../ui/ConfirmClearButton';
import { Label } from '../../ui/Label';
import { NumberInput, PreferenceLabel, PreferenceRow } from './Controls';

export function RecentSearchControls(): React.JSX.Element {
  const { t } = useTranslation();
  const clear = useSearchStore((state) => state.removeRecent);
  const count = useSearchStore((state) => state.settings.recent.length);
  const failed = useSearchStore((state) => state.saveFailed);
  const enabled = useSettingsStore((state) => state.settings?.rememberRecentSearches ?? true);
  return (
    <PreferenceRow>
      <PreferenceLabel name="maxRecentSearches" />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('mediaSearch.saveFailed')}
        </p>
      )}
      <ButtonGroup className="ms-auto">
        <NumberInput
          name="maxRecentSearches"
          max={100}
          unit={t('preferences.items')}
          disabled={!enabled}
        />
        <ConfirmClearButton
          label={t('preferences.clearSearches')}
          description={t('preferences.clearSearchesDescription')}
          disabled={!count}
          onConfirm={async () => clear()}
        />
      </ButtonGroup>
    </PreferenceRow>
  );
}

export function HistoryControls(): React.JSX.Element {
  const { t } = useTranslation();
  const clear = useHistoryStore((state) => state.clear);
  const count = useHistoryStore((state) => state.storedCount);
  return (
    <PreferenceRow>
      <PreferenceLabel name="historyLimit" id="historyLimitItems" />
      <ButtonGroup className="ms-auto">
        <NumberInput name="historyLimitItems" max={5000} unit={t('preferences.items')} />
        <ConfirmClearButton
          label={t('preferences.clearHistory')}
          description={t('preferences.clearHistoryDescription')}
          disabled={!count}
          onConfirm={clear}
        />
      </ButtonGroup>
    </PreferenceRow>
  );
}

export function CacheControls(): React.JSX.Element {
  const { t } = useTranslation();
  const summary = useSettingsStore((state) => state.cacheSummary);
  const refresh = useSettingsStore((state) => state.refreshCacheSummary);
  const clear = useSettingsStore((state) => state.clearCache);
  const compact = useSettingsStore((state) => state.settings?.compactMode);
  useEffect(() => {
    if (compact) return;
    let running = false;
    let timer: number | undefined;
    const sync = (): void => {
      window.clearInterval(timer);
      if (document.hidden) return;
      const poll = async (): Promise<void> => {
        if (running) return;
        running = true;
        try {
          await refresh();
        } finally {
          running = false;
        }
      };
      void poll();
      timer = window.setInterval(poll, 1000);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [compact, refresh]);
  return (
    <PreferenceRow>
      <div className="me-auto space-y-1">
        <Label htmlFor="cacheLimitMb">{t('preferences.cacheLimit')}</Label>
        <p className="text-xs text-muted-foreground">
          {t('preferences.cacheCurrent')}{' '}
          {summary ? formatBytes(summary.sizeBytes) : t('preferences.loading')}
        </p>
      </div>
      <ButtonGroup className="ms-auto">
        <NumberInput name="cacheLimitMb" max={500} unit="MB" />
        <ConfirmClearButton
          label={t('preferences.clearCache')}
          description={t('preferences.clearCacheDescription')}
          disabled={!summary?.hasClearableEntries}
          onConfirm={clear}
        />
      </ButtonGroup>
    </PreferenceRow>
  );
}

export function ResetPreferences(): React.JSX.Element {
  const { t } = useTranslation();
  const reset = useSettingsStore((state) => state.resetPreferences);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  async function confirmReset(): Promise<void> {
    setBusy(true);
    setDone(false);
    try {
      setDone(await reset());
    } finally {
      setBusy(false);
    }
  }
  return (
    <PreferenceRow>
      <span className="text-sm font-medium">{t('preferences.resetPreferences')}</span>
      {done && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('preferences.resetDone')}
        </p>
      )}
      <ConfirmClearButton
        label={t('preferences.resetPreferences')}
        description={t('preferences.resetDescription')}
        disabled={busy}
        trigger={
          <Button
            className="ms-auto h-9"
            variant="destructive"
            icon="reload"
            label={t('preferences.reset')}
            loading={busy}
          />
        }
        onConfirm={confirmReset}
      />
    </PreferenceRow>
  );
}
