import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  Notification,
  powerSaveBlocker,
  Tray
} from 'electron';
import { APP_ICON, APP_NAME } from '../appIdentity';
import { showCompletionNotification } from './completionNotification';
import { fetchThumbnailImage } from './thumbnailService';
import type { AppSettings, DownloadProgress, QueueItem, VideoMetadata } from '../../shared/types';
import { isQueueDuplicateCandidate, playlistKey } from '../../shared/playlist';
import en from '../../renderer/src/i18n/en_US.json';
import tr from '../../renderer/src/i18n/tr_TR.json';
import zh from '../../renderer/src/i18n/zh_CN.json';

// Electron uses values above one for indeterminate taskbar progress.
const INDETERMINATE_PROGRESS = 2;

function messages(settings: AppSettings): typeof en {
  return settings.interfaceLanguage === 'tr_TR'
    ? tr
    : settings.interfaceLanguage === 'zh_CN'
      ? zh
      : en;
}

export async function confirmHistoryRemoval(
  settings: AppSettings,
  count: number
): Promise<boolean> {
  const { preferences, actions } = messages(settings);
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: APP_NAME,
    message: preferences.retentionTitle,
    detail: preferences.retentionMessage.replace('{{count}}', String(count)),
    buttons: [actions.cancel, preferences.retentionConfirm],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  return response === 1;
}

export async function allowQueueItem(
  settings: AppSettings,
  items: QueueItem[],
  metadata: VideoMetadata
): Promise<boolean> {
  const key = playlistKey(metadata.webpageUrl ?? metadata.url);
  if (
    settings.duplicateQueueItems === 'allow' ||
    !items.some(
      (item) =>
        isQueueDuplicateCandidate(item) &&
        playlistKey(item.metadata.webpageUrl ?? item.metadata.url) === key
    )
  ) {
    return true;
  }
  if (settings.duplicateQueueItems === 'skip') return false;
  const { preferences, actions } = messages(settings);
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: APP_NAME,
    message: preferences.duplicateTitle,
    detail: preferences.duplicateMessage.replace('{{title}}', () => metadata.title),
    buttons: [actions.cancel, preferences.addAnyway],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  return response === 1;
}

export class DesktopPreferences {
  private window?: BrowserWindow;
  private tray?: Tray;
  private quitting = false;
  private blocker?: number;
  private active = 0;
  private readonly progress = new Map<string, number>();

  constructor(private readonly settings: () => AppSettings) {
    app.on('before-quit', () => {
      this.quitting = true;
    });
    app.once('will-quit', () => {
      this.quitting = true;
      this.tray?.destroy();
      this.setActive(0);
    });
  }

  private show = (): void => {
    const win = this.window;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };

  attach(win: BrowserWindow, firstWindow: boolean): void {
    this.window = win;
    this.apply();
    win.on('close', (event) => {
      if (!this.quitting && this.tray && this.settings().closeToTray) {
        event.preventDefault();
        win.hide();
      }
    });
    win.on('closed', () => {
      if (this.window === win) this.window = undefined;
    });
    if (firstWindow && this.settings().startMinimized) {
      win.once('ready-to-show', () => {
        if (!win.isDestroyed()) win.minimize();
      });
    }
  }

  apply(): void {
    const preferences = this.settings();
    if (preferences.closeToTray && this.window) {
      if (!this.tray) {
        this.tray = new Tray(
          nativeImage.createFromPath(APP_ICON).resize({ width: 18, height: 18 })
        );
        this.tray.setToolTip(APP_NAME);
        this.tray.on('click', this.show);
      }
      const labels = messages(preferences).preferences;
      this.tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: labels.trayShow, click: this.show },
          { type: 'separator' },
          { label: labels.trayQuit, click: () => app.quit() }
        ])
      );
    } else if (this.tray) {
      if (this.window && !this.window.isVisible()) this.show();
      this.tray.destroy();
      this.tray = undefined;
    }
    this.window?.setAlwaysOnTop(preferences.alwaysOnTop);
    this.setActive(this.active);
  }

  setActive(count: number): void {
    this.active = count;
    const prevent = count > 0 && !this.quitting && this.settings().preventSleep !== false;
    if (prevent && this.blocker === undefined) {
      this.blocker = powerSaveBlocker.start('prevent-app-suspension');
    }
    if (!prevent && this.blocker !== undefined) {
      powerSaveBlocker.stop(this.blocker);
      this.blocker = undefined;
    }
    if (!count) this.progress.clear();
    this.refreshProgress();
  }

  private refreshProgress(): void {
    if (!this.window || this.window.isDestroyed()) return;
    const values = [...this.progress.values()];
    const progress =
      !this.active || !this.settings().taskbarProgress
        ? -1
        : values.length && !values.includes(INDETERMINATE_PROGRESS)
          ? values.reduce((sum, value) => sum + value, 0) / values.length
          : INDETERMINATE_PROGRESS;
    this.window.setProgressBar(progress);
  }

  report(item: QueueItem, progress: DownloadProgress): void {
    const { stage, percentage } = progress;
    if (stage !== 'completed' && stage !== 'failed' && stage !== 'cancelled') {
      this.progress.set(
        item.id,
        percentage != null && Number.isFinite(percentage)
          ? Math.max(0, Math.min(1, percentage / 100))
          : INDETERMINATE_PROGRESS
      );
      this.refreshProgress();
      return;
    }
    this.progress.delete(item.id);
    this.refreshProgress();
    // Pausing a worker also cancels its process, but the item stays in the queue.
    if (stage === 'cancelled' && item.status !== 'cancelled') return;
    void this.notify(item, stage, progress.outputPath ?? item.outputPath).catch((error) => {
      // A desktop notification failure must never undo a completed job.
      console.warn('Desktop notification failed', error);
    });
  }

  private async notify(
    item: QueueItem,
    stage: 'completed' | 'failed' | 'cancelled',
    output?: string
  ): Promise<void> {
    const enabled = (): boolean => {
      const settings = this.settings();
      return !this.quitting && !!settings.desktopNotifications && !!settings.notifyWhen?.[stage];
    };
    if (!enabled() || !Notification.isSupported()) return;
    const { title: body, thumbnail } = item.metadata;
    const image = stage === 'completed' && thumbnail ? await fetchThumbnailImage(thumbnail) : null;
    if (!enabled()) return;
    const { preferences, download } = messages(this.settings());
    const title =
      stage === 'completed'
        ? download.completed
        : stage === 'failed'
          ? preferences.downloadFailed
          : preferences.downloadCancelled;
    const notification = new Notification({ title, body, icon: image ?? APP_ICON });
    if (stage === 'completed' && output) {
      showCompletionNotification(notification, output);
      return;
    }
    notification.on('click', this.show);
    notification.show();
  }
}
