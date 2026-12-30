/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Run after the production build with node tests/renderer/queue-smoke.mjs.
// Set COSMO_HISTORY_PROFILE=1 to profile 100, 500, 1,000 and 5,000 loaded history rows.
// Reuse the isolated smoke profile, renderer and preload. IPC stays in memory.
import assert from 'node:assert/strict';
import { exerciseRenderer } from './interaction-smoke.mjs';
import { writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

if (!process.versions.electron) {
  const { runSmoke, smokeTarget } = await import('../../scripts/verify-smoke.mjs');
  await runSmoke({
    ...smokeTarget(false),
    timeoutMs: 180_000,
    entry: fileURLToPath(import.meta.url)
  });
} else {
  const { app, BrowserWindow, ipcMain, session } = await import('electron');
  const profile = process.env.COSMO_SMOKE_PROFILE;
  assert.ok(profile && /^cosmo-smoke-[a-z0-9]+$/i.test(basename(profile)));
  assert.equal(resolve(app.commandLine.getSwitchValue('user-data-dir')), resolve(profile));
  for (const key of ['userData', 'sessionData', 'downloads', 'temp']) app.setPath(key, profile);
  app.whenReady().then(async () => {
    session.defaultSession.webRequest.onBeforeRequest((request, done) =>
      done({ cancel: /^https?:/.test(request.url) })
    );
    try {
      const settings = {
        automaticUpdates: false,
        interfaceLanguage: 'en_US',
        cookiesBrowser: 'none',
        recordHistory: false,
        compactMode: false,
        defaultDownloadLocation: profile,
        lastDownloadDirectory: profile,
        lastMediaTab: 'queue',
        reduceMotion: 'on'
      };
      const options = {
        outputFormat: 'mp4',
        resolution: 'auto',
        frameRate: 'auto',
        videoBitrate: 'auto',
        audioBitrate: 'auto',
        videoCodec: 'auto',
        audioCodec: 'auto'
      };
      const items = Array.from({ length: 1000 }, (_, i) => ({
        id: 'q' + i,
        status: 'pending',
        settings,
        exportSettings: { ...options, trimStartSeconds: 0 },
        metadata: {
          title: 'Item ' + i,
          requestId: 'q' + i,
          url: 'https://example.invalid/' + i,
          containers: [],
          videoCodecs: [],
          audioCodecs: [],
          fpsOptions: [],
          formats: []
        }
      }));
      const snapshot = { items, paused: true };
      const failed = {
        ...items[0],
        id: 'failed',
        status: 'fetch_failed',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        metadata: {
          ...items[0].metadata,
          title: 'Fetch failure',
          url: 'https://example.invalid/retry'
        }
      };
      const replies = {
        'queue:get': snapshot,
        'history:get': { entries: [failed], totalCount: 1, storedCount: 1 },
        'clipboard:read-text': '',
        'search:get-settings': {
          provider: null,
          includeHistory: true,
          includeQueue: true,
          recent: []
        },
        'settings:get': settings,
        'settings:get-export-preferences': { lastUsed: options, presets: [] },
        'system:detect-cookie-browsers': [],
        'video:get-cache-summary': { sizeBytes: 0, hasClearableEntries: false },
        'updates:get-state': { status: 'idle' },
        'app:environment': { platform: process.platform, version: '1.0.0', isPackaged: false },
        'window:set-minimum-height': true,
        'window:set-compact-mode': null
      };
      for (const [channel, data] of Object.entries(replies)) {
        ipcMain.handle(channel, () => ({ ok: true, data }));
      }
      ipcMain.handle('settings:update', (_event, update) => ({
        ok: true,
        data: Object.assign(settings, update)
      }));
      const actions = [];
      for (const channel of ['queue:add', 'queue:start', 'queue:resume', 'history:requeue']) {
        ipcMain.handle(channel, () => {
          actions.push(channel);
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'Unexpected action' } };
        });
      }
      ipcMain.handle('video:fetch-metadata', (_event, { url, requestId, forceRefresh }) => {
        actions.push({ url, forceRefresh });
        return {
          result: { ok: true, data: { ...failed.metadata, requestId, title: 'Retried preview' } }
        };
      });
      const moves = [];
      ipcMain.handle('queue:move-many', (_event, request) => {
        moves.push(request);
        const from = items.findIndex((item) => item.id === request.itemIds[0]);
        items.splice(request.targetIndex, 0, ...items.splice(from, 1));
        return { ok: true, data: snapshot };
      });
      const win = new BrowserWindow({
        show: false,
        width: 1200,
        height: 900,
        webPreferences: {
          offscreen: true,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
          preload: resolve('out/preload/index.js')
        }
      });
      const web = win.webContents;
      const run = (code) => web.executeJavaScript(code);
      const wait = async (condition, message) => {
        for (let attempt = 0; attempt < 120; attempt++) {
          if (await run(condition)) return;
          await delay(50);
        }
        assert.fail(message);
      };
      await win.loadFile(resolve('out/renderer/index.html'));
      const list = `document.querySelector('[role="list"][aria-label="Queue"]')`;
      const item = (id) => `document.querySelector('[data-queue-id="q${id}"]')`;
      await wait(item(1) + ' !== null', 'The production renderer did not load the queue.');
      assert.equal(await run('document.documentElement.lang'), 'en-US');
      assert.equal(
        await run(
          `document.querySelector('header [aria-label="Always on top"]')?.getAttribute('aria-pressed')`
        ),
        'false'
      );
      const [mounted, height, extent] = await run(`[
      ${list}.querySelectorAll('[role="listitem"]').length,
      ${item(1)}.getBoundingClientRect().height,
      ${list}.scrollHeight
    ]`);
      assert.ok(mounted > 0 && mounted < 70);
      assert.ok(Math.abs(extent - height * items.length) < 2);
      assert.equal(await run(`${item(1)}.getAttribute('aria-setsize')`), String(items.length));
      await run(`${list}.scrollTop=${height}*500`);
      await wait(item(501) + ' !== null', 'Scrollbar jump left the viewport empty.');
      await run(`${item(501)}.querySelector('button').focus()`);
      const press = async (code) => {
        await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{
        code:'${code}',key:'${code}',bubbles:true,cancelable:true
      }))`);
      };
      await press('Space');
      await wait(item(501) + '.hasAttribute("data-dragging")', 'Keyboard sort never started.');
      await press('ArrowDown');
      await wait(item(501) + '.textContent.includes("#503")', 'Sort preview did not update.');
      await press('Space');
      await wait(item(501) + '.getAttribute("aria-posinset")==="503"', 'Drop did not commit.');
      assert.deepEqual(moves, [{ itemIds: ['q501'], targetIndex: 502 }]);
      await run(`document.querySelector('[role="tab"][aria-label="History"]').dispatchEvent(
        new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true })
      )`);
      const failure = `document.querySelector('button[aria-label="Fetch failure"]')`;
      await wait(failure + ' !== null', 'Failed history entry missing.');
      await run(failure + '.click()');
      const bottom = `document.querySelector('[data-slot="app-bottom-bar"]')`;
      await wait(bottom + '.innerText.includes("Fetch failure")', 'Wrong export target.');
      await run(
        `${bottom}.querySelector('[data-slot="logo"][data-name="cosmo"]').closest('button').click()`
      );
      await wait(
        bottom + '.innerText.includes("Retried preview")',
        'Retry did not restore the preview.'
      );
      // A second fetch from the URL bar debounce would discard user edits.
      await delay(850);
      assert.deepEqual(actions, [{ url: failed.metadata.url, forceRefresh: true }]);
      console.log('Queue and retry smoke passed.', {
        mounted,
        total: items.length,
        height,
        extent
      });
      await exerciseRenderer({ web, ipcMain, items, settings, snapshot, run, wait, item, list });
      await writeFile(join(profile, 'verified.json'), JSON.stringify({ ok: true }), { flag: 'wx' });
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
}
