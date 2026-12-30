import type { i18n } from 'i18next';
import type { EngineUpdateState } from '@shared/engineUpdate';
import type { AppEnvironment, UpdateState } from '@shared/types';

type UpdateSummary = {
  message: string;
  failed: boolean;
  details: { name: string; version: string; status: string; failed: boolean }[];
};

export function updateSummary(
  app: UpdateState,
  engine: EngineUpdateState | undefined,
  environment: AppEnvironment | null,
  i18n: i18n
): UpdateSummary {
  const t = i18n.getFixedT(i18n.language);
  const appName = environment?.name ?? t('app.title');
  const version = app.updateInfo?.version;
  const available: string[] = [];
  const details: UpdateSummary['details'] = [];
  const appError = app.error ?? app.unavailableReason;
  const appAvailable = app.status === 'available';
  if (appAvailable) available.push(version ? `${appName} (v${version})` : appName);

  const installed = environment?.version ? 'v' + environment.version : '';
  const target =
    version && (appAvailable || app.status === 'downloading' || app.status === 'downloaded')
      ? 'v' + version
      : '';
  const appStatus = t(`updates.status.${app.status}`, {
    version,
    percent: Math.round(app.progress?.percent ?? 0)
  });
  details.push({
    name: appName,
    version: [installed, target].filter(Boolean).join(' → '),
    status:
      appError ??
      (appAvailable
        ? t('updates.availableTitle')
        : app.status === 'not_available'
          ? t('preferences.engine.current')
          : appStatus),
    failed: !!appError || app.status === 'error' || app.status === 'unavailable'
  });

  if (engine) {
    for (const item of [{ name: 'yt-dlp', ...engine }, ...(engine.components ?? [])]) {
      const { name, currentVersion, latestVersion, status } = item;
      if (status === 'available') available.push(name);
      const failed = status === 'error';
      details.push({
        name,
        failed,
        version:
          status === 'available' && latestVersion
            ? `${currentVersion} → ${latestVersion}`
            : currentVersion,
        status: failed
          ? ('error' in item && item.error) || t('preferences.engine.checkFailed', { name })
          : status === 'available'
            ? t('updates.availableTitle')
            : t(`preferences.engine.${status}`)
      });
    }
  }

  const failed = details.some((row) => row.failed);
  let message = appStatus;
  if (app.status === 'downloading' || app.status === 'downloaded') {
    message = appError ?? appStatus;
  } else if (available.length === 1 && appAvailable && version) {
    message = t('preferences.engine.appAvailable', { name: appName, version });
  } else if (available.length) {
    const names = new Intl.ListFormat(i18n.language.replace('_', '-')).format(available);
    message = t(
      available.length === 1 ? 'preferences.engine.available' : 'preferences.engine.availableMany',
      { names }
    );
  } else if (failed) {
    message = t(
      details.every((row) => row.failed) ? 'preferences.engine.error' : 'preferences.engine.partial'
    );
  } else if (app.status === 'not_available' && engine) {
    message = t('preferences.engine.allCurrent');
  }
  return { message, failed, details };
}
