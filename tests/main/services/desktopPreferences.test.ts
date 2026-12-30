import { resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import {
  app,
  dialog,
  powerSaveBlocker,
  shell,
  type BrowserWindow,
  type NativeImage
} from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { AppSettings, QueueItem } from '@shared/types';
import { allowQueueItem, DesktopPreferences } from '@main/services/desktopPreferences';
import { fetchThumbnailImage } from '@main/services/thumbnailService';

const system = vi.hoisted(() => ({
  trayCreated: vi.fn(),
  destroy: vi.fn(),
  setMenu: vi.fn(),
  supported: vi.fn(),
  notify: vi.fn()
}));

vi.mock('@main/appIdentity', () => ({ APP_NAME: 'Cosmo Downloader', APP_ICON: 'app.png' }));
vi.mock('@main/services/thumbnailService', () => ({ fetchThumbnailImage: vi.fn() }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    app: Object.assign(new EventEmitter(), { quit: vi.fn() }),
    dialog: { showMessageBox: vi.fn() },
    Menu: { buildFromTemplate: vi.fn((entries) => entries) },
    nativeImage: { createFromPath: vi.fn(() => ({ resize: vi.fn() })) },
    powerSaveBlocker: { start: vi.fn(), stop: vi.fn() },
    shell: { showItemInFolder: vi.fn() },
    Tray: class extends EventEmitter {
      setToolTip = vi.fn();
      setContextMenu = system.setMenu;
      destroy = system.destroy;
      constructor() {
        super();
        system.trayCreated(this);
      }
    },
    Notification: class extends EventEmitter {
      static isSupported = system.supported;
      constructor(private readonly options: unknown) {
        super();
      }
      show(): void {
        system.notify(this.options, this);
      }
    }
  };
});

class FakeWindow extends EventEmitter {
  isDestroyed = vi.fn(() => false);
  isVisible = vi.fn(() => true);
  isMinimized = vi.fn(() => false);
  setAlwaysOnTop = vi.fn();
  setProgressBar = vi.fn();
  minimize = vi.fn();
  restore = vi.fn();
  focus = vi.fn();
  hide = vi.fn();
  show = vi.fn();
}

let settings: AppSettings;
let window: FakeWindow;
let desktop: DesktopPreferences;

function queueItem(id = 'one', status: QueueItem['status'] = 'active'): QueueItem {
  return {
    id,
    status,
    settings,
    metadata: {
      requestId: id,
      title: 'An example $& video',
      url: 'https://www.youtube.com/watch?v=abc123',
      containers: [],
      formats: [],
      fpsOptions: [],
      videoCodecs: [],
      audioCodecs: []
    },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    exportSettings: DEFAULT_EXPORT_SETTINGS
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  settings = createDefaultSettings('downloads');
  window = new FakeWindow();
  desktop = new DesktopPreferences(() => settings);
  desktop.attach(window as unknown as BrowserWindow, true);
  system.supported.mockReturnValue(true);
  vi.mocked(fetchThumbnailImage).mockResolvedValue(null);
});

afterEach(() => {
  app.removeAllListeners();
  vi.restoreAllMocks();
});

describe('desktop activity', () => {
  it('keeps one suspension blocker for every active worker and reapplies preference changes immediately', () => {
    vi.mocked(powerSaveBlocker.start).mockReturnValueOnce(0).mockReturnValueOnce(4);
    desktop.setActive(1);
    desktop.setActive(2);
    desktop.setActive(1);
    expect(powerSaveBlocker.start).toHaveBeenCalledExactlyOnceWith('prevent-app-suspension');
    expect(powerSaveBlocker.stop).not.toHaveBeenCalled();
    settings.preventSleep = false;
    desktop.apply();
    expect(powerSaveBlocker.stop).toHaveBeenCalledExactlyOnceWith(0);
    settings.preventSleep = true;
    desktop.apply();
    desktop.setActive(0);
    expect(powerSaveBlocker.stop).toHaveBeenLastCalledWith(4);
    expect(powerSaveBlocker.stop).toHaveBeenCalledTimes(2);
  });

  it('shows indeterminate progress, averages concurrent transfers and drops finished jobs', () => {
    desktop.setActive(2);
    expect(window.setProgressBar).toHaveBeenLastCalledWith(2);
    desktop.report(queueItem(), { stage: 'downloading', stageLabel: '', percentage: 25 });
    desktop.report(queueItem('two'), { stage: 'processing', stageLabel: '', percentage: 75 });
    expect(window.setProgressBar).toHaveBeenLastCalledWith(0.5);
    settings.taskbarProgress = false;
    desktop.apply();
    expect(window.setProgressBar).toHaveBeenLastCalledWith(-1);
    settings.taskbarProgress = true;
    desktop.apply();
    expect(window.setProgressBar).toHaveBeenLastCalledWith(0.5);
    desktop.report(queueItem(), { stage: 'completed', stageLabel: '' });
    expect(window.setProgressBar).toHaveBeenLastCalledWith(0.75);
    desktop.setActive(0);
    expect(window.setProgressBar).toHaveBeenLastCalledWith(-1);
    desktop.setActive(1);
    expect(window.setProgressBar).toHaveBeenLastCalledWith(2);
  });

  it('clamps invalid progress and stops updating a closed window', () => {
    desktop.setActive(1);
    desktop.report(queueItem(), { stage: 'processing', stageLabel: '', percentage: NaN });
    expect(window.setProgressBar).toHaveBeenLastCalledWith(2);
    desktop.report(queueItem(), { stage: 'downloading', stageLabel: '', percentage: 120 });
    expect(window.setProgressBar).toHaveBeenLastCalledWith(1);
    desktop.report(queueItem(), { stage: 'downloading', stageLabel: '', percentage: -10 });
    expect(window.setProgressBar).toHaveBeenLastCalledWith(0);
    window.emit('closed');
    window.setProgressBar.mockClear();
    desktop.setActive(0);
    expect(window.setProgressBar).not.toHaveBeenCalled();
  });

  it('replaces the initial taskbar zero when one active transfer lacks a total', () => {
    desktop.setActive(2);
    const downloading = { stage: 'downloading', stageLabel: '' } as const;
    desktop.report(queueItem(), { ...downloading, percentage: 0 });
    desktop.report(queueItem('two'), { ...downloading, percentage: 60 });
    desktop.report(queueItem(), { ...downloading, downloadedBytes: 128 });
    expect(window.setProgressBar).toHaveBeenLastCalledWith(2);
    desktop.report(queueItem(), { ...downloading, percentage: 20 });
    expect(window.setProgressBar).toHaveBeenLastCalledWith(0.4);
  });
});

describe('desktop notifications', () => {
  it('preserves the completed thumbnail and reveals the result on click', async () => {
    const item = queueItem('one', 'completed');
    item.metadata.thumbnail = 'https://example.invalid/thumb.png';
    const icon = {} as NativeImage;
    vi.mocked(fetchThumbnailImage).mockResolvedValueOnce(icon);
    desktop.report(item, { stage: 'completed', stageLabel: '', outputPath: 'result.mp4' });
    await Promise.resolve();
    expect(fetchThumbnailImage).toHaveBeenCalledWith(item.metadata.thumbnail);
    expect(system.notify).toHaveBeenCalledWith(
      { icon, title: 'Completed', body: item.metadata.title },
      expect.anything()
    );
    system.notify.mock.calls[0][1].emit('click');
    expect(shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(resolve('result.mp4'));
  });

  it('reveals each final file once after the banner times out and its queue row changes', () => {
    const first = queueItem('first', 'completed');
    const second = queueItem('second', 'completed');
    const a = resolve('Some folder', 'Müzik, track (1).mp3');
    const b = resolve('Some folder', '视频 (2).mp4');
    first.outputPath = resolve('old.mp3');
    second.outputPath = b;
    desktop.report(first, { stage: 'completed', stageLabel: '', outputPath: a });
    desktop.report(second, { stage: 'completed', stageLabel: '' });
    first.outputPath = second.outputPath = undefined;
    const [one, two] = system.notify.mock.calls.map((call) => call[1]);
    one.emit('close', { reason: 'timedOut' });
    two.emit('close', { reason: 'timedOut' });
    expect(shell.showItemInFolder).not.toHaveBeenCalled();
    two.emit('click');
    one.emit('click');
    one.emit('click');
    expect(vi.mocked(shell.showItemInFolder).mock.calls).toEqual([[b], [a]]);
    expect(window.focus).not.toHaveBeenCalled();
  });

  it('restores the app for a failure and never sends a cancellation for a pause', () => {
    settings.notifyWhen = { completed: false, failed: true, cancelled: true };
    desktop.report(queueItem('one', 'paused'), { stage: 'cancelled', stageLabel: '' });
    desktop.report(queueItem('two', 'failed'), { stage: 'failed', stageLabel: '' });
    expect(system.notify).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Download failed', icon: 'app.png' }),
      expect.anything()
    );
    window.isMinimized.mockReturnValue(true);
    system.notify.mock.calls[0][1].emit('click');
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
    desktop.report(queueItem('three', 'cancelled'), { stage: 'cancelled', stageLabel: '' });
    expect(system.notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Download cancelled' }),
      expect.anything()
    );
  });

  it('honors event selection, the global switch and platform support before loading thumbnails', () => {
    desktop.report(queueItem('one', 'cancelled'), { stage: 'cancelled', stageLabel: '' });
    const item = queueItem();
    item.metadata.thumbnail = 'https://example.invalid/thumb.jpg';
    settings.desktopNotifications = false;
    desktop.report(item, { stage: 'completed', stageLabel: '' });
    settings.desktopNotifications = true;
    system.supported.mockReturnValue(false);
    desktop.report(item, { stage: 'completed', stageLabel: '' });
    expect(system.notify).not.toHaveBeenCalled();
    expect(fetchThumbnailImage).not.toHaveBeenCalled();
  });

  it('drops a pending notification if the preference changed during image loading', async () => {
    const item = queueItem();
    item.metadata.thumbnail = 'https://example.invalid/thumb.jpg';
    desktop.report(item, { stage: 'completed', stageLabel: '' });
    settings.desktopNotifications = false;
    await Promise.resolve();
    expect(fetchThumbnailImage).toHaveBeenCalledOnce();
    expect(system.notify).not.toHaveBeenCalled();
  });
});

describe('tray and startup', () => {
  it('only minimizes the first window once', () => {
    settings.startMinimized = true;
    const first = new FakeWindow();
    desktop.attach(first as unknown as BrowserWindow, true);
    first.emit('ready-to-show');
    first.emit('ready-to-show');
    expect(first.minimize).toHaveBeenCalledOnce();
    const second = new FakeWindow();
    desktop.attach(second as unknown as BrowserWindow, false);
    second.emit('ready-to-show');
    expect(second.minimize).not.toHaveBeenCalled();
  });

  it('hides on close, restores from the tray and makes a hidden window visible before disabling the tray', () => {
    settings.closeToTray = true;
    desktop.apply();
    desktop.apply();
    expect(system.trayCreated).toHaveBeenCalledOnce();
    const preventDefault = vi.fn();
    window.emit('close', { preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(window.hide).toHaveBeenCalledOnce();
    system.trayCreated.mock.calls[0][0].emit('click');
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
    window.isVisible.mockReturnValue(false);
    settings.closeToTray = false;
    desktop.apply();
    expect(window.show).toHaveBeenCalledTimes(2);
    expect(system.destroy).toHaveBeenCalledOnce();
    window.emit('close', { preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it('lets explicit quit pass through close-to-tray and releases desktop resources', () => {
    settings.closeToTray = true;
    desktop.apply();
    vi.mocked(powerSaveBlocker.start).mockReturnValue(19);
    desktop.setActive(1);
    const menu = system.setMenu.mock.calls[0][0];
    menu[0].click();
    expect(window.show).toHaveBeenCalledOnce();
    menu[2].click();
    expect(app.quit).toHaveBeenCalledOnce();
    app.emit('before-quit');
    const preventDefault = vi.fn();
    window.emit('close', { preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    app.emit('will-quit');
    expect(system.destroy).toHaveBeenCalledOnce();
    expect(powerSaveBlocker.stop).toHaveBeenCalledExactlyOnceWith(19);
  });
});

describe('duplicate queue items', () => {
  it.each(['ask', 'skip'] as const)(
    'allows a retained completed row to be downloaded again with %s',
    async (policy) => {
      settings.duplicateQueueItems = policy;
      const item = queueItem('retained', 'completed');
      expect(await allowQueueItem(settings, [item], item.metadata)).toBe(true);
      expect(dialog.showMessageBox).not.toHaveBeenCalled();
    }
  );

  it('applies skip and allow to different links for the same video without prompting', async () => {
    const item = queueItem();
    const other = { ...item.metadata, url: 'https://youtu.be/abc123?t=5' };
    settings.duplicateQueueItems = 'skip';
    expect(await allowQueueItem(settings, [item], other)).toBe(false);
    expect(
      await allowQueueItem(settings, [item], { ...other, url: 'https://youtu.be/different' })
    ).toBe(true);
    settings.duplicateQueueItems = 'allow';
    expect(await allowQueueItem(settings, [item], other)).toBe(true);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
  });

  it('defaults to asking and requires explicit confirmation with a literal title', async () => {
    const item = queueItem();
    const prompt = vi.mocked(dialog.showMessageBox);
    prompt.mockResolvedValueOnce({ response: 0, checkboxChecked: false });
    expect(await allowQueueItem(settings, [item], item.metadata)).toBe(false);
    expect(prompt).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultId: 0,
        cancelId: 0,
        detail: expect.stringContaining(item.metadata.title)
      })
    );
    prompt.mockResolvedValueOnce({ response: 1, checkboxChecked: false });
    expect(await allowQueueItem(settings, [item], item.metadata)).toBe(true);
  });
});
