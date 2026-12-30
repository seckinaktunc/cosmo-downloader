import log from 'electron-log/main';
import type { UpdateState, IpcResult } from '../../shared/types';
import { redactLog } from './diagnostics';

export const CHECK_TIMEOUT_MS = 10_000;
export const PROGRESS_STALL_MS = 30_000;
export const ERROR_AUTO_CLOSE_DELAY_MS = 3_000;
const INSTALL_TIMEOUT_MS = 15_000;

export type OrchestratorOutcome =
  'no-update' | 'continued-without-update' | 'installing' | 'failed';

export type SplashHandle = {
  isDestroyed: () => boolean;
  close: () => void;
  sendShowContinueLink: () => void;
  sendAutoCloseSoon: (delayMs: number) => void;
};

export type UpdateServiceLike = {
  checkOnLaunch: () => Promise<IpcResult<UpdateState>>;
  download: () => Promise<{ ok: boolean }>;
  retryDownload: () => Promise<{ ok: boolean }>;
  install: () => { ok: boolean; error?: { message: string } };
  onStateChange: (listener: (state: UpdateState) => void) => () => void;
};

export type LaunchUpdateOrchestratorOptions = {
  updateService: UpdateServiceLike;
  createSplash: () => SplashHandle;
  onBeforeQuit: (listener: () => void) => () => void;
  installTimeoutMs?: number;
  checkTimeoutMs?: number;
  progressStallMs?: number;
  errorAutoCloseDelayMs?: number;
};

export type LaunchUpdateController = {
  promise: Promise<OrchestratorOutcome>;
  continueWithoutUpdate: () => void;
};

export function runLaunchUpdateCheck(
  options: LaunchUpdateOrchestratorOptions
): LaunchUpdateController {
  const checkTimeoutMs = options.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  const progressStallMs = options.progressStallMs ?? PROGRESS_STALL_MS;
  const errorAutoCloseDelayMs = options.errorAutoCloseDelayMs ?? ERROR_AUTO_CLOSE_DELAY_MS;

  let resolve: (outcome: OrchestratorOutcome) => void = () => {};
  const promise = new Promise<OrchestratorOutcome>((res) => {
    resolve = res;
  });

  let splash: SplashHandle | null = null;
  let resolved = false;
  let checkTimer: NodeJS.Timeout | null = null;
  let installTimer: NodeJS.Timeout | null = null;
  let removeQuitListener: (() => void) | undefined;
  let installing = false;
  let stallTimer: NodeJS.Timeout | null = null;
  let autoCloseTimer: NodeJS.Timeout | null = null;
  let retryAttempted = false;
  let awaitingDownload = false;
  let downloadFailed = false;
  let lastTransferred = -1;
  let unsubscribe: (() => void) | null = null;

  const clearTimer = (handle: NodeJS.Timeout | null): null => {
    if (handle) {
      clearTimeout(handle);
    }
    return null;
  };

  const clearAllTimers = (): void => {
    checkTimer = clearTimer(checkTimer);
    stallTimer = clearTimer(stallTimer);
    autoCloseTimer = clearTimer(autoCloseTimer);
  };

  const finish = (outcome: OrchestratorOutcome): void => {
    if (resolved) {
      return;
    }
    resolved = true;
    clearAllTimers();
    installTimer = clearTimer(installTimer);
    removeQuitListener?.();
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    if (outcome !== 'installing' && splash != null && !splash.isDestroyed()) {
      splash.close();
    }
    resolve(outcome);
  };

  const armStallTimer = (): void => {
    stallTimer = clearTimer(stallTimer);
    stallTimer = setTimeout(() => {
      if (splash != null && !splash.isDestroyed()) {
        splash.sendShowContinueLink();
      }
    }, progressStallMs);
  };

  const ensureSplash = (): SplashHandle => {
    if (splash == null) {
      splash = options.createSplash();
    }
    return splash;
  };

  const handleAvailable = async (): Promise<void> => {
    if (splash) return;
    checkTimer = clearTimer(checkTimer);
    ensureSplash();
    armStallTimer();
    // The updater can publish an error and reject the same request. Do not
    // count the second signal as a failure of an already-running retry.
    awaitingDownload = true;
    const result = await options.updateService.download().catch(() => ({ ok: false }));
    awaitingDownload = false;
    if ((!result.ok || downloadFailed) && !resolved && !installing) {
      await handleDownloadError();
    }
  };

  const handleProgress = (state: UpdateState): void => {
    const transferred = state.progress?.transferred ?? 0;
    if (transferred !== lastTransferred) {
      lastTransferred = transferred;
      armStallTimer();
    }
  };

  const handleDownloaded = (): void => {
    // quitAndInstall returns void. It can emit an error synchronously or fail
    // to quit later, including before downloadUpdate has finished resolving.
    installing = true;
    clearAllTimers();
    removeQuitListener = options.onBeforeQuit(() => finish('installing'));
    installTimer = setTimeout(() => {
      log.error('[launch-update] installer did not initiate quit');
      finish('failed');
    }, options.installTimeoutMs ?? INSTALL_TIMEOUT_MS);
    try {
      const result = options.updateService.install();
      if (!result.ok) {
        log.error('[launch-update] install refused', redactLog(result.error?.message ?? ''));
        finish('failed');
      }
    } catch (error) {
      log.error('[launch-update] install failed', redactLog(String(error)));
      finish('failed');
    }
  };

  const scheduleAutoClose = (): void => {
    if (resolved || installing || autoCloseTimer) return;
    stallTimer = clearTimer(stallTimer);
    if (splash != null && !splash.isDestroyed()) {
      splash.sendAutoCloseSoon(errorAutoCloseDelayMs);
    }
    autoCloseTimer = setTimeout(() => {
      finish('failed');
    }, errorAutoCloseDelayMs);
  };

  const handleDownloadError = async (): Promise<void> => {
    if (retryAttempted) {
      scheduleAutoClose();
      return;
    }

    retryAttempted = true;
    if (splash != null && !splash.isDestroyed()) {
      splash.sendShowContinueLink();
    }
    const result = await options.updateService.retryDownload().catch(() => ({ ok: false }));
    if (!result.ok) {
      scheduleAutoClose();
    }
  };

  const onState = (state: UpdateState): void => {
    if (resolved) {
      return;
    }
    if (installing) {
      if (state.status === 'error') finish('failed');
      return;
    }

    switch (state.status) {
      case 'available':
        void handleAvailable();
        break;
      case 'downloading':
        handleProgress(state);
        break;
      case 'downloaded':
        handleDownloaded();
        break;
      case 'idle':
      case 'not_available':
      case 'unavailable':
        finish('no-update');
        break;
      case 'error':
        if (awaitingDownload) downloadFailed = true;
        else if (splash) void handleDownloadError();
        else finish('no-update');
        break;
      default:
        break;
    }
  };

  unsubscribe = options.updateService.onStateChange(onState);

  checkTimer = setTimeout(() => {
    log.info('[launch-update] check timed out');
    finish('no-update');
  }, checkTimeoutMs);

  void options.updateService
    .checkOnLaunch()
    .then((result) => {
      // An unavailable feed can return without publishing any state event.
      if (
        !installing &&
        !splash &&
        (!result.ok || ['idle', 'unavailable', 'not_available'].includes(result.data.status))
      )
        finish('no-update');
    })
    .catch((error) => {
      if (installing || resolved) return;
      log.error('[launch-update] checkOnLaunch threw:', redactLog(String(error)));
      finish('no-update');
    });

  return {
    promise,
    continueWithoutUpdate: () => finish('continued-without-update')
  };
}
