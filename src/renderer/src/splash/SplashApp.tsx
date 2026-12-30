import AppIcon from '@renderer/components/ui/AppIcon';
import { IconLoader2 } from '@tabler/icons-react';
import { SplashButton } from './SplashButton';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SplashEvent, UpdateState } from '../../../shared/types';
import { resolveSupportedLocale } from '../i18n';
import { formatBytes } from '../lib/formatters';

export function SplashApp(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<UpdateState>({ status: 'idle' });
  const [showContinueLink, setShowContinueLink] = useState(false);
  const [autoCloseSeconds, setAutoCloseSeconds] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    void window.cosmo.settings.get().then((result) => {
      if (!cancelled && result.ok)
        void i18n.changeLanguage(resolveSupportedLocale(result.data.interfaceLanguage));
    });

    void window.cosmo.updates.getState().then((result) => {
      if (!cancelled && result.ok) setState(result.data);
    });

    const unsubscribeState = window.cosmo.updates.onState((next) => {
      setState(next);
    });

    const unsubscribeSplash = window.cosmo.updates.onSplashEvent((event: SplashEvent) => {
      if (event.kind === 'show-continue-link') {
        setShowContinueLink(true);
      } else if (event.kind === 'auto-close-soon') {
        setAutoCloseSeconds(Math.ceil(event.delayMs / 1000));
      }
    });

    return () => {
      cancelled = true;
      unsubscribeState();
      unsubscribeSplash();
    };
  }, [i18n]);

  useEffect(() => {
    if (autoCloseSeconds == null) return;
    if (autoCloseSeconds <= 0) return;

    const handle = window.setTimeout(() => {
      setAutoCloseSeconds(autoCloseSeconds - 1);
    }, 1000);

    return () => window.clearTimeout(handle);
  }, [autoCloseSeconds]);

  const version = state.updateInfo?.version ?? '';
  const transferred = state.progress?.transferred;
  const total = state.progress?.total;
  const percent = Math.max(0, Math.min(100, Math.round(state.progress?.percent ?? 0)));

  const headline = useMemo(() => {
    if (autoCloseSeconds != null) return t('updates.splash.errorStarting');
    if (state.status === 'downloaded') return t('updates.splash.installing');

    return t('updates.splash.downloading', { version });
  }, [autoCloseSeconds, state.status, t, version]);

  const progressLabel =
    transferred != null && total != null && total > 0
      ? t('updates.splash.progress', {
          transferred: formatBytes(transferred),
          total: formatBytes(total)
        })
      : null;

  const showIndeterminate = state.status === 'downloaded' || autoCloseSeconds != null;

  const handleContinue = (): void => {
    void window.cosmo.updates.continueWithoutUpdate();
  };

  const handleViewChangelog = (): void => {
    if (!version) return;
    void window.cosmo.updates.openReleasePage(version);
  };

  return (
    <div className="drag-region flex h-screen w-screen flex-col items-center justify-center gap-4 bg-linear-to-b from-gray-950 to-gray-900 p-8 text-white select-none">
      <div className="flex flex-col w-full gap-6">
        <div className="relative flex items-center justify-center">
          <AppIcon className="shrink-0" style={{ width: '5rem', height: '5rem' }} />
          <div className="absolute size-16 animate-pulse rounded-full bg-white blur-[3rem]" />
        </div>
        <div className="flex flex-col items-center w-full gap-2">
          <span className="text-base font-medium">{headline}</span>
          <div className="col-span-3 w-full h-2 overflow-hidden rounded-lg bg-gray-900 box-content border border-white/10">
            {showIndeterminate ? (
              <div className="h-full w-1/3 animate-pulse rounded-full bg-white/70" />
            ) : (
              <div
                className="h-full rounded-lg bg-linear-to-r from-primary/50 to-primary bg-no-repeat transition-all"
                style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
              />
            )}
          </div>

          {progressLabel ? (
            <span className="text-xs text-white/50">{progressLabel}</span>
          ) : (
            <IconLoader2
              stroke={2}
              className="shrink-0 animate-spin opacity-50"
              style={{ width: '1rem', height: '1rem' }}
            />
          )}
        </div>
      </div>
      <div className="flex gap-2">
        <SplashButton
          icon="logs"
          label={t('updates.splash.viewChangelog')}
          onClick={handleViewChangelog}
          disabled={!version}
        />
        {showContinueLink && autoCloseSeconds == null && (
          <SplashButton
            icon="chevronsRight"
            iconPosition="end"
            label={t('updates.splash.continueLink')}
            onClick={handleContinue}
          />
        )}
      </div>
    </div>
  );
}
