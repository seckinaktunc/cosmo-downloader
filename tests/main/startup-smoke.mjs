/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Exercise the bundled startup path in Electron. No feed, clipboard or installer
// is used. Only the updater events and OS boundaries are simulated.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!process.versions.electron) {
  const { runSmoke, smokeTarget } = await import('../../scripts/verify-smoke.mjs');
  for (const scenario of [
    'offline',
    'stalled',
    'available',
    'installing',
    'refused',
    'delayed-error',
    'no-quit'
  ]) {
    await runSmoke({
      ...smokeTarget(false),
      entry: fileURLToPath(import.meta.url),
      env: { ...process.env, COSMO_STARTUP_FIXTURE: scenario }
    });
  }
} else {
  const { app, clipboard, session, autoUpdater: nativeUpdater } = await import('electron');
  const profile = process.env.COSMO_SMOKE_PROFILE;
  assert.ok(profile && /^cosmo-smoke-[a-z0-9]+$/i.test(basename(profile)));
  assert.equal(resolve(app.commandLine.getSwitchValue('user-data-dir')), resolve(profile));
  for (const key of ['userData', 'sessionData', 'appData', 'downloads', 'temp'])
    app.setPath(key, profile);
  const file = join(profile, 'settings.json');
  writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), automaticUpdates: true })
  );
  clipboard.readText = async () => '';
  globalThis.fetch = async () => {
    throw Error('Network blocked in test');
  };
  app
    .whenReady()
    .then(() =>
      session.defaultSession.webRequest.onBeforeRequest((request, done) =>
        done({ cancel: /^https?:/.test(request.url) })
      )
    );
  const scenario = process.env.COSMO_STARTUP_FIXTURE;
  const hasUpdate = scenario !== 'stalled' && scenario !== 'offline';
  const attemptInstall = hasUpdate && scenario !== 'available';
  const update = { version: '99.0.0' };
  let checks = 0,
    downloads = 0,
    installs = 0,
    main = 0,
    splash = 0;
  const updater = Object.assign(new EventEmitter(), {
    checkForUpdates: async () => {
      checks++;
      if (scenario === 'offline') throw Error('Offline fixture');
      if (scenario === 'stalled') return new Promise(() => {});
      updater.emit('update-available', update);
      return update;
    },
    downloadUpdate: async () => {
      downloads++;
      if (attemptInstall) await new Promise((done) => updater.once('download-settled', done));
    },
    quitAndInstall: () => {
      installs++;
      const reject = () => updater.emit('error', new Error('Simulated missing installer'));
      if (scenario === 'refused') reject();
      if (scenario === 'delayed-error') setTimeout(reject, 100);
      if (scenario === 'installing') setImmediate(() => app.quit());
    }
  });
  const require = createRequire(import.meta.url);
  require.cache[require.resolve('electron-updater')] = { exports: { autoUpdater: updater } };
  Object.defineProperty(app, 'isPackaged', { value: true });
  delete process.env.COSMO_SMOKE_TEST;
  let verified = false;
  app.once('will-quit', () => {
    assert.ok(verified);
    assert.equal(checks, 1);
    assert.equal(splash, Number(hasUpdate));
    assert.equal(downloads, Number(hasUpdate));
    assert.equal(installs, Number(attemptInstall));
    assert.equal(main, Number(scenario !== 'installing'));
    writeFileSync(join(profile, 'verified.json'), JSON.stringify({ ok: true }));
  });
  const start = performance.now();
  app.on('browser-window-created', (_, win) => {
    win.show = win.showInactive = () => {};
    const c = win.webContents;
    c.once('did-finish-load', async () => {
      try {
        const run = (js) => c.executeJavaScript(js);
        if (c.getURL().endsWith('/splash.html')) {
          splash++;
          const result = await run('window.cosmo.updates.getState()');
          assert.equal(result.data.status, 'downloading');
          assert.equal(await run('!!window.cosmo.queue'), false);
          if (attemptInstall) {
            verified = scenario === 'installing';
            updater.emit('update-downloaded', update);
            if (process.platform === 'darwin') {
              assert.equal(installs, 0);
              nativeUpdater.emit('update-downloaded');
            }
            updater.emit('download-settled');
            console.log('Simulated installation requested from splash', scenario);
          } else {
            await run('window.cosmo.updates.continueWithoutUpdate()').catch((error) => {
              if (!c.isDestroyed() && !/Render frame was disposed/.test(error.message)) throw error;
            });
          }
          return;
        }
        main++;
        const until = performance.now() + 10000;
        while (!(await run("!!document.querySelector('button:not([disabled])')"))) {
          assert.ok(performance.now() < until, 'No enabled control');
          await delay(10);
        }
        const settings = await run('window.cosmo.settings.get()');
        assert.equal(settings.ok, true);
        const elapsed = performance.now() - start;
        if (scenario === 'stalled') assert.ok(elapsed >= 10000);
        console.log(scenario, 'main control and IPC ready in', elapsed.toFixed(1), 'ms');
        verified = true;
        app.quit();
        app.quit();
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  await import(pathToFileURL(resolve('out/main/index.js')).href);
}
