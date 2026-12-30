/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Exercise the actual main bundle, IPC authorization, preload and JSON stores.
// Stub only OS dialogs, clipboard and outgoing requests, in a disposable profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { join, resolve, basename } from 'node:path';
import {
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  utimesSync,
  existsSync
} from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

if (!process.versions.electron) {
  const { runSmoke, smokeTarget } = await import('../../scripts/verify-smoke.mjs');
  const target = { ...smokeTarget(false), entry: fileURLToPath(import.meta.url) };
  await runSmoke({
    ...target,
    env: { ...process.env, COSMO_TEST_STALL_PORT: '', COSMO_TEST_MEDIA_PORT: '' }
  });
  // The parent owns the server so it can independently confirm that yt-dlp
  // closed both transfers before Electron exited.
  const encoder = resolve(
    'resources',
    'bin',
    process.platform + '-' + process.arch,
    process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  );
  const media = execFileSync(
    encoder,
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=160x90:rate=25:duration=1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-movflags',
      'frag_keyframe+empty_moov',
      '-f',
      'mp4',
      'pipe:1'
    ],
    { windowsHide: true, timeout: 15000 }
  );
  const served = new Set();
  const active = new Set();
  const server = createServer((req, res) => {
    if (req.url === '/ready') {
      res.end(
        active.size >= 2 && served.has('/0.mp4') && served.has('/1.mp4') ? 'ready' : 'waiting'
      );
      return;
    }
    served.add(req.url);
    if (req.url.startsWith('/valid-')) {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': media.length });
      res.end(media);
      return;
    }
    active.add(res);
    res.once('close', () => active.delete(res));
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': 1000000 });
    res.write(Buffer.alloc(1024));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    await runSmoke({
      ...target,
      env: {
        ...process.env,
        COSMO_TEST_STALL_PORT: String(server.address().port),
        COSMO_TEST_MEDIA_PORT: '',
        NO_PROXY: '127.0.0.1'
      }
    });
    assert.ok(served.has('/0.mp4') && served.has('/1.mp4'));
    assert.equal(active.size, 0);
    await runSmoke({
      ...target,
      env: {
        ...process.env,
        COSMO_TEST_MEDIA_PORT: String(server.address().port),
        COSMO_TEST_STALL_PORT: '',
        NO_PROXY: '127.0.0.1'
      }
    });
    assert.ok(served.has('/valid-0.mp4') && served.has('/valid-1.mp4'));
    console.log(
      'Two parallel exports with the same title produced two distinct files and completed history.'
    );
    console.log(
      'Two simultaneous transfers closed on quit. Queue paused, history settled, staging removed.'
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
} else {
  const { app, dialog, clipboard, session, Notification, shell } = await import('electron');
  const profile = process.env.COSMO_SMOKE_PROFILE;
  assert.ok(profile && /^cosmo-smoke-[a-z0-9]+$/i.test(basename(profile)));
  assert.equal(resolve(app.commandLine.getSwitchValue('user-data-dir')), resolve(profile));
  for (const key of ['userData', 'sessionData', 'appData', 'downloads', 'temp'])
    app.setPath(key, profile);
  const read = (name) => JSON.parse(readFileSync(join(profile, name + '.json'), 'utf8'));
  const write = (name, data) => writeFileSync(join(profile, name + '.json'), JSON.stringify(data));
  const success = !!process.env.COSMO_TEST_MEDIA_PORT;
  const port = Number(process.env.COSMO_TEST_MEDIA_PORT || process.env.COSMO_TEST_STALL_PORT);
  const settings = {
    simultaneousDownloads: 2,
    recordHistory: true,
    removeCompletedItems: true,
    ...read('settings'),
    desktopNotifications: success,
    lastNotifiedAppVersion: app.getVersion(),
    historyLimitItems: 1000,
    logRetentionDays: 0,
    historyRetentionDays: 0,
    historyVisibility: { failed: false }
  };
  const notified = [];
  const selected = [];
  if (success) {
    // Keep only weak references in the OS stub so it cannot mask a lost click handler.
    Notification.isSupported = () => true;
    Notification.prototype.show = function () {
      notified.push(new WeakRef(this));
      this.emit('close', { reason: 'timedOut' });
    };
    shell.showItemInFolder = (file) => selected.push(file);
  }
  write('settings', settings);
  const stamp = new Date().toISOString();
  const rows = Array.from({ length: 600 }, (_, n) => ({
    id: 'row-' + n,
    status: n === 0 ? 'started' : n % 2 ? 'failed' : 'completed',
    createdAt: stamp,
    updatedAt: stamp,
    metadata: { requestId: 'id-' + n, title: 'Sample ' + n, url: 'https://example.invalid/' + n },
    exportSettings: { outputFormat: port || n % 2 ? 'mp3' : 'mp4' },
    settings
  }));
  if (port) {
    assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
    const jobs = rows.slice(0, 2).map((row, i) => ({
      ...row,
      status: 'pending',
      metadata: {
        ...row.metadata,
        title: 'Fixture',
        url: 'http://127.0.0.1:' + port + (success ? '/valid-' : '/') + i + '.mp4'
      }
    }));
    if (success) {
      // Requeue one partially recovered history record over real IPC. Neither
      // the duplicate ID nor invalid metadata may replace the usable record.
      const fetched = { ...jobs[1], status: 'fetched' };
      write('history', [
        fetched,
        { ...fetched, metadata: jobs[0].metadata },
        { id: 'bad', metadata: {} }
      ]);
      write('queue', [jobs[0]]);
    } else write('queue', jobs);
  } else {
    write('history', [...rows, { id: 'damaged', metadata: {} }]);
    write('queue', [{ ...rows[0], status: 'active' }]);
  }
  mkdirSync(join(profile, 'logs'), { recursive: true });
  const log = join(profile, 'logs', 'old.log');
  writeFileSync(log, 'retained');
  utimesSync(log, 1, 1);
  clipboard.readText = async () => '';
  const localFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw Error('Offline fixture');
  };
  let confirmed = false;
  const prompts = [];
  dialog.showMessageBox = async (options) => {
    prompts.push(options);
    return { response: confirmed ? 1 : 0, checkboxChecked: false };
  };
  delete process.env.COSMO_SMOKE_TEST;
  app
    .whenReady()
    .then(() =>
      session.defaultSession.webRequest.onBeforeRequest((request, done) =>
        done({ cancel: /^https?:/.test(request.url) })
      )
    );
  if (port) {
    app.once('will-quit', () => {
      const history = read('history');
      assert.equal(history.length, 2);
      if (success) {
        assert.ok(history.every((row) => row.status === 'completed'));
        assert.equal(new Set(history.map((row) => row.outputPath)).size, 2);
        for (const row of history) {
          assert.ok(row.outputPath.startsWith(profile) && row.outputPath.endsWith('.mp3'));
          assert.ok(readFileSync(row.outputPath).length > 1000);
        }
      } else {
        assert.equal(read('queue').length, 2);
        assert.ok(read('queue').every((row) => row.status === 'paused'));
        assert.ok(history.every((row) => row.status === 'cancelled'));
      }
      assert.ok(!readdirSync(profile).some((name) => name.startsWith('.cosmo-')));
      write('verified', { ok: true });
    });
  }
  let previousWindow;
  app.on('browser-window-created', (_, win) => {
    win.show = win.showInactive = () => {};
    const c = win.webContents;
    const call = async (source) => {
      const result = await c.executeJavaScript('window.cosmo.' + source);
      assert.equal(result.ok, true, source + ' failed');
      return result.data;
    };
    c.once('did-finish-load', async () => {
      try {
        await delay(300);
        if (port) {
          if (previousWindow) {
            assert.ok(previousWindow.isDestroyed());
            const snapshot = await call('queue.get()');
            assert.deepEqual(snapshot.run, { position: 2, total: 2 });
            assert.equal(snapshot.items.length, 2);
            for (const item of snapshot.items) {
              assert.equal(item.status, 'active');
              assert.equal(snapshot.progressById[item.id].queuedItemId, item.id);
            }
            console.log('Replacement window recovered both active transfers and their progress.');
            app.quit();
            return;
          }
          if (success) {
            const recovered = await call('history.get({offset:0,limit:0,includeEntryId:"row-1"})');
            assert.equal(recovered.totalCount, 1);
            assert.deepEqual(recovered.selectedEntry.metadata.formats, []);
            assert.ok(recovered.selectedEntry.metadata.url.endsWith('/valid-1.mp4'));
            const queued = await call('history.requeue({entryId:"row-1"})');
            assert.equal(queued.items.length, 2);
            assert.equal(queued.items[1].historyEntryId, 'row-1');
          }
          await call('queue.start()');
          const deadline = Date.now() + 30000;
          if (success) {
            while (Date.now() < deadline) {
              const { entries } = await call('history.get({offset:0,limit:10})');
              if (entries.length === 2 && entries.every((e) => e.status === 'completed')) {
                // Force collection before reproducing a delayed Notification Center click.
                const { Session } = await import('node:inspector/promises');
                const inspector = new Session();
                inspector.connect();
                try {
                  await inspector.post('HeapProfiler.collectGarbage');
                } finally {
                  inspector.disconnect();
                }
                assert.equal(notified.length, 2);
                assert.deepEqual(selected, []);
                for (const ref of notified.reverse()) {
                  const notification = ref.deref();
                  assert.ok(notification, 'Completion notification was collected before the click');
                  notification.emit('click');
                }
                assert.deepEqual(selected.sort(), entries.map((row) => row.outputPath).sort());
                console.log(
                  'Both simulated clicks targeted the finished MP3 files after garbage collection.'
                );
                app.quit();
                return;
              }
              assert.ok(!entries.some((e) => e.status === 'failed'), 'Media export failed');
              await delay(100);
            }
            assert.fail('Timed out waiting for both exports');
          }
          while (
            (await (await localFetch('http://127.0.0.1:' + port + '/ready')).text()) !== 'ready'
          ) {
            assert.ok(Date.now() < deadline, 'Timed out waiting for both transfers');
            await delay(100);
          }
          // Model platforms that stay resident after the last window closes.
          // Create the replacement through the real app activation handler.
          previousWindow = win;
          const listeners = app.rawListeners('window-all-closed');
          app.removeAllListeners('window-all-closed');
          app.once('window-all-closed', () => {
            for (const listener of listeners) app.on('window-all-closed', listener);
            setImmediate(() => app.emit('activate'));
          });
          win.destroy();
          return;
        }
        const old = await call('history.get({offset:0,limit:1})');
        assert.equal(old.storedCount, 600);
        const backup = readdirSync(profile).find((name) =>
          name.startsWith('history.json.corrupt-')
        );
        assert.ok(backup);
        assert.equal(JSON.parse(readFileSync(join(profile, backup), 'utf8')).length, 601);
        assert.equal(old.entries[0].status, 'cancelled');
        assert.deepEqual(old.entries[0].metadata.fpsOptions, []);
        assert.equal((await call('queue.get()')).items[0].status, 'paused');
        const reset = await call('settings.reset()');
        assert.equal(reset.settings.historyLimitItems, 1000);
        assert.equal(reset.settings.logRetentionDays, 0);
        assert.equal(reset.settings.clipboardPrefetchEnabled, false);
        assert.equal(prompts.length, 0);
        assert.equal((await call('history.get({offset:0,limit:10})')).totalCount, 600);
        assert.equal(
          (await c.executeJavaScript('window.cosmo.settings.update({historyLimitItems:0})')).ok,
          false
        );
        await call('settings.update({historyVisibility:{failed:false},automaticUpdates:false})');
        const cancelled = await call('settings.update({historyLimitItems:500})');
        assert.equal(cancelled.historyLimitItems, 1000);
        assert.equal(prompts.length, 1);
        assert.ok(prompts[0].detail.includes('100'));
        assert.equal(prompts[0].cancelId, 0);
        assert.equal((await call('history.get({offset:0,limit:1})')).storedCount, 600);
        confirmed = true;
        await call('settings.update({historyLimitItems:500})');
        assert.equal((await call('history.get({offset:0,limit:1})')).storedCount, 500);
        assert.equal(prompts.length, 2);
        assert.equal(existsSync(log), true);
        // Quit immediately after IPC acknowledgement, before disk debounce.
        const exportSettings = { ...old.entries[0].exportSettings, outputFormat: 'mp3' };
        await Promise.all([
          call(
            'queue.updateExportSettings(' +
              JSON.stringify({ itemId: 'row-0', exportSettings }) +
              ')'
          ),
          call(
            'history.updateExportSettings(' +
              JSON.stringify({ entryId: 'row-0', exportSettings }) +
              ')'
          )
        ]);
        app.once('will-quit', () => {
          const records = read('history');
          assert.equal(records.length, 500);
          assert.equal(records[0].status, 'cancelled');
          for (const [index, record] of records.entries()) {
            assert.equal(record.id, rows[index].id);
            assert.equal(
              record.exportSettings.outputFormat,
              index === 0 ? 'mp3' : rows[index].exportSettings.outputFormat
            );
          }
          assert.equal(read('settings').historyLimitItems, 500);
          assert.equal(read('queue')[0].status, 'paused');
          assert.equal(read('queue')[0].exportSettings.outputFormat, 'mp3');
          write('verified', { ok: true });
          console.log(
            'Reset retained 600 entries. Cancel retained 600. Confirmation removed 100. Shutdown committed 500.'
          );
        });
        app.quit();
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  await import(pathToFileURL(resolve('out/main/index.js')).href);
}
