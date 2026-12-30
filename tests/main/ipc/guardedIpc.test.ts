import { EventEmitter } from 'node:events';
import { join, resolve } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { IPC_CHANNELS as c } from '@shared/ipc';
import { handleIpc, stopIpc } from '@main/ipc/guardedIpc';
import { isWebLink, registerRenderer } from '@main/ipc/rendererAccess';
import { requestRules } from '@main/ipc/requestValidation';
import { mergeSettings } from '@main/services/settingsService';
import { replaceExtension } from '@main/services/filename';
import { savedMetadata } from '@main/services/savedMedia';
import { parseMetadata } from '@main/services/videoMetadataService';
import { validateUrl } from '@shared/url';

const { handle, openExternal } = vi.hoisted(() => ({
  handle: vi.fn(),
  openExternal: vi.fn().mockResolvedValue(undefined)
}));
vi.mock('electron', () => ({ ipcMain: { handle }, shell: { openExternal } }));

const file = 'file:///test%20folder/index.html';
const settings = createDefaultSettings(resolve('fake-downloads'));
const metadata = {
  requestId: 'request-1',
  title: 'fixture',
  url: 'https://media.example/video',
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  formats: [],
  fpsOptions: []
};
const job = { settings, metadata, exportSettings: DEFAULT_EXPORT_SETTINGS };

type TestFrame = { url: string; detached: boolean; origin: string };
type Sender = EventEmitter & {
  setWindowOpenHandler: ReturnType<typeof vi.fn>;
  session: {
    setPermissionCheckHandler: ReturnType<typeof vi.fn>;
    setPermissionRequestHandler: ReturnType<typeof vi.fn>;
  };
};

function renderer(
  role: 'main' | 'splash' = 'main',
  url = file
): {
  frame: TestFrame;
  sender: Sender;
  event: IpcMainInvokeEvent;
} {
  const frame = { url, detached: false, origin: new URL(url).origin };
  const sender = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    mainFrame: frame,
    getURL: () => frame.url,
    setWindowOpenHandler: vi.fn(),
    session: { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() }
  });
  registerRenderer(sender as unknown as WebContents, role, url);
  const event = { sender, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  return { sender, frame, event };
}

function register(
  channel: keyof typeof requestRules,
  handler = vi.fn(() => ({ ok: true, data: settings }))
): {
  invoke: (
    event: unknown,
    ...args: unknown[]
  ) => Promise<import('@shared/types').IpcResult<unknown>>;
  handler: typeof handler;
} {
  handleIpc(channel, handler);
  return { invoke: handle.mock.lastCall![1], handler };
}

beforeEach(() => vi.clearAllMocks());

describe('IPC authorization', () => {
  it('rejects unregistered senders, detached and child frames and stale documents before invoking the handler', async () => {
    const { invoke, handler } = register(c.queue.start);
    const { sender, frame, event } = renderer();
    for (const request of [
      { ...event, sender: { ...sender } },
      { ...event, senderFrame: null },
      { ...event, senderFrame: { ...frame } }
    ])
      expect(await invoke(request)).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' }
      });
    frame.detached = true;
    expect((await invoke(event)).ok).toBe(false);
    frame.detached = false;
    frame.url = 'file:///test%20folder/another.html';
    expect((await invoke(event)).ok).toBe(false);
    frame.url = file;
    sender.emit('destroyed');
    expect((await invoke(event)).ok).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });

  it('permits the configured dev origin and document including in-page fragments', async () => {
    const { invoke, handler } = register(c.settings.get);
    const { frame, event } = renderer('main', 'http://localhost:5173/');
    frame.url += '#queue';
    expect((await invoke(event)).ok).toBe(true);
    frame.origin = 'null';
    expect((await invoke(event)).ok).toBe(false);
    frame.origin = 'http://localhost:5173';
    frame.url = 'http://localhost:5173/splash.html';
    expect((await invoke(event)).ok).toBe(false);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('restricts splash calls and exposes only the locale from settings', async () => {
    const { event } = renderer('splash', 'file:///test/splash.html');
    expect(await register(c.settings.get).invoke(event)).toEqual({
      ok: true,
      data: { interfaceLanguage: 'en_US' }
    });
    expect((await register(c.updates.continueWithoutUpdate).invoke(event)).ok).toBe(true);
    expect((await register(c.updates.getState).invoke(event)).ok).toBe(true);
    expect((await register(c.updates.openReleasePage).invoke(event, '1.2.3-beta.1')).ok).toBe(true);
    for (const channel of [
      c.updates.install,
      c.queue.start,
      c.settings.reset,
      c.clipboard.readText
    ]) {
      const { invoke, handler } = register(channel);
      expect((await invoke(event)).ok).toBe(false);
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it('rejects unsafe requests before side effects and preserves special response envelopes', async () => {
    const { event } = renderer();
    const { invoke, handler } = register(c.video.fetchMetadata);
    const request = { requestId: 'request-1', url: metadata.url, settings };
    for (const body of [
      null,
      { ...request, requestId: '../test' },
      { ...request, url: 'invalid' },
      { ...request, settings: {} }
    ]) {
      expect(await invoke(event, body)).toMatchObject({
        source: 'fresh',
        result: { ok: false, error: { code: 'VALIDATION_ERROR' } }
      });
    }
    expect(await invoke(event, request, 'extra')).toMatchObject({ result: { ok: false } });
    expect(handler).not.toHaveBeenCalled();
    await invoke(event, request);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('returns a safe error if an operation rejects', async () => {
    const { event } = renderer();
    const { invoke, handler } = register(c.queue.start);
    handler.mockRejectedValueOnce(new Error('private-path'));
    const result = await invoke(event);
    expect(result).toMatchObject({ ok: false, error: { code: 'UNKNOWN' } });
    expect(JSON.stringify(result)).not.toContain('private-path');
  });

  it('blocks requests once shutdown begins', async () => {
    const { event } = renderer();
    const { invoke, handler } = register(c.queue.resume);
    stopIpc();
    expect((await invoke(event)).ok).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('request contracts', () => {
  it('accepts real restored settings, optional timestamps and normalized clipboard URLs', () => {
    const value = mergeSettings(settings, {
      cookiesBrowser: 'firefox',
      clipboardPrefetchEnabled: true,
      autoPasteLinks: true,
      interfaceLanguage: 'zh_CN',
      theme: 'system',
      simultaneousDownloads: 5
    });
    for (const [key, input] of Object.entries(value)) {
      expect(requestRules[c.settings.update]({ [key]: input }), key).toBe(true);
    }
    const candidate = validateUrl('media.example/watch?v=123').normalized;
    expect(
      requestRules[c.video.fetchMetadata]({
        settings: value,
        url: candidate,
        requestId: metadata.requestId,
        allowPlaylist: true,
        forceRefresh: undefined
      })
    ).toBe(true);
    expect(requestRules[c.clipboard.writeText](candidate)).toBe(true);
    expect(requestRules[c.clipboard.readText](undefined)).toBe(true);
  });

  it('preserves incomplete source hints and normalized history while rejecting raw invalid media', () => {
    const parsed = parseMetadata(metadata.requestId, metadata.url, {
      title: 'Live',
      formats: [{ format_id: 'A', ext: 'mp4', vcodec: 'h264', fps: 0 }]
    });
    expect(requestRules[c.queue.add]({ ...job, metadata: parsed })).toBe(true);
    const raw = { url: metadata.url, formats: [null], fpsOptions: [null, -2, 25] };
    expect(requestRules[c.queue.add]({ ...job, metadata: raw })).toBe(false);
    const recovered = savedMetadata(raw, metadata.requestId);
    const fetch = { ...job, metadata: recovered, status: 'fetched' };
    expect(requestRules[c.history.recordFetch](fetch)).toBe(true);
    expect(requestRules[c.history.recordFetch]({ ...fetch, logPath: 'relative' })).toBe(false);
    expect(requestRules[c.history.recordFetch]({ ...fetch, logPath: resolve('media.log') })).toBe(
      true
    );
  });

  it.each([
    ['Clip', 'Clip.mp4'],
    ['Clip.part.webm', 'Clip.part.mp4'],
    ['Clip.MP4', 'Clip.mp4'],
    ['.hidden', '.hidden.mp4']
  ])('normalizes native Save As name %s before queue validation', (selected, expected) => {
    const savePath = replaceExtension(resolve('Downloads folder', selected), 'mp4');
    expect(savePath).toBe(resolve('Downloads folder', expected));
    expect(
      requestRules[c.queue.add]({ ...job, exportSettings: { ...job.exportSettings, savePath } })
    ).toBe(true);
  });

  it('keeps absolute media paths with whitespace, Unicode and a changed case', () => {
    const savePath = resolve('Downloads folder', 'İstanbul and 中国.MP4');
    expect(
      requestRules[c.queue.add]({ ...job, exportSettings: { ...job.exportSettings, savePath } })
    ).toBe(true);
    expect(requestRules[c.shell.openPath]({ path: savePath })).toBe(true);
    if (process.platform === 'win32') {
      expect(
        requestRules[c.shell.openPath]({ path: String.raw`\\media-server\shared\file.mp4` })
      ).toBe(true);
      expect(requestRules[c.shell.openPath]({ path: 'C:relative.mp4' })).toBe(false);
    }
  });

  it('accepts the active UI defaults and rejects malformed sensitive fields', () => {
    const add = requestRules[c.queue.add];
    expect(add(job)).toBe(true);
    const savePath = join(settings.defaultDownloadLocation, 'fixture.mp4');
    expect(add({ ...job, exportSettings: { ...job.exportSettings, savePath } })).toBe(true);
    for (const value of [
      { ...job, metadata: { ...metadata, url: 'file:///fixture' } },
      { ...job, metadata: { ...metadata, formats: [null] } },
      { ...job, settings: { ...settings, cookiesBrowser: 'invalid' } },
      { ...job, settings: { ...settings, defaultDownloadLocation: 'relative' } },
      { ...job, exportSettings: { ...job.exportSettings, savePath: 'relative.mp4' } },
      { ...job, exportSettings: { ...job.exportSettings, trimStartSeconds: Infinity } },
      { ...job, exportSettings: { ...job.exportSettings, outputFormat: 'unknown' } },
      { ...job, outputPath: savePath + '.other' }
    ])
      expect(add(value)).toBe(false);
  });

  it('preserves disabled playlist entries while validating selected media', () => {
    const entries = [
      { id: '1', title: 'private', url: '', unavailable: true },
      { id: '2', title: 'available', url: metadata.url }
    ];
    const request = {
      ...job,
      metadata: { ...metadata, playlist: { entries } },
      indices: [1],
      includeDuplicates: false
    };
    const add = requestRules[c.queue.addPlaylist];
    expect(add(request)).toBe(true);
    expect(add({ ...request, indices: [-1] })).toBe(false);
    entries[1].url = 'invalid';
    expect(add(request)).toBe(false);
  });

  it('validates settings patches, native operations and sizes', () => {
    for (const patch of [
      { launchAtStartup: 'true' },
      { historyLimitItems: 0 },
      { historyRetentionDays: 1 },
      { historyVisibility: { failed: 'false' } },
      { unknown: true },
      { cacheLimitMb: NaN }
    ])
      expect(requestRules[c.settings.update](patch)).toBe(false);
    expect(requestRules[c.settings.update]({ historyLimitItems: 5000, closeToTray: true })).toBe(
      true
    );
    expect(requestRules[c.window.action]('unexpected')).toBe(false);
    expect(requestRules[c.window.setCompactMode]({ enabled: true, contentHeight: Infinity })).toBe(
      false
    );
    expect(requestRules[c.window.setCompactMode]({ enabled: false })).toBe(true);
    expect(requestRules[c.updates.checkEngine]('invalid')).toBe(false);
    expect(requestRules[c.shell.openPath]({ path: 'relative' })).toBe(false);
    expect(requestRules[c.logs.read]({ logPath: resolve('test.log'), before: null })).toBe(true);
    expect(
      requestRules[c.video.fetchScrubPreviewFragment]({
        url: metadata.url,
        headers: { Referer: 'A\nB' }
      })
    ).toBe(false);
  });
});

describe('native renderer policy', () => {
  it('denies external windows and opens only approved web links in the OS browser', () => {
    const { sender, frame } = renderer();
    const popup = sender.setWindowOpenHandler.mock.calls[0][0];
    for (const url of [
      'invalid',
      'https://',
      'file:///local',
      'custom:thing',
      'https://user@media.example',
      'https://media.example\n'
    ]) {
      expect(isWebLink(url)).toBe(false);
      expect(popup({ url })).toEqual({ action: 'deny' });
    }
    expect(popup({ url: metadata.url })).toEqual({ action: 'deny' });
    frame.url = 'about:blank';
    popup({ url: metadata.url });
    renderer('splash').sender.setWindowOpenHandler.mock.calls[0][0]({ url: metadata.url });
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(metadata.url);
  });

  it('blocks cross-document, subframe and redirect navigation and denies permission requests', () => {
    const { sender } = renderer();
    const preventDefault = vi.fn();
    sender.emit('will-frame-navigate', { isMainFrame: true, url: file, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    sender.emit('will-frame-navigate', { isMainFrame: true, url: metadata.url, preventDefault });
    sender.emit('will-frame-navigate', { isMainFrame: false, url: file, preventDefault });
    sender.emit('will-redirect', { preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(3);
    expect(sender.session.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
    const grant = vi.fn();
    sender.session.setPermissionRequestHandler.mock.calls[0][0](sender, 'notifications', grant);
    expect(grant).toHaveBeenCalledWith(false);
  });
});
