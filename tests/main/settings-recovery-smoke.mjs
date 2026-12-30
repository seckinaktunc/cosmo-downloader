/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Use the production main bundle and preload in private, offline profiles.
import assert from 'node:assert/strict';
import { join, resolve, basename } from 'node:path';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, utimesSync } from 'node:fs';
import io from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

if (!process.versions.electron) {
  const { runSmoke, smokeTarget } = await import('../../scripts/verify-smoke.mjs');
  for (const mode of ['continue', 'retry', 'restore', 'reset']) {
    await runSmoke({
      ...smokeTarget(false),
      entry: fileURLToPath(import.meta.url),
      env: { ...process.env, COSMO_SETTINGS_CASE: mode }
    });
  }
} else {
  const { app, dialog, clipboard, session, nativeTheme } = await import('electron');
  const mode = process.env.COSMO_SETTINGS_CASE;
  const profile = process.env.COSMO_SMOKE_PROFILE;
  assert.ok(profile && /^cosmo-smoke-[a-z0-9]+$/i.test(basename(profile)));
  assert.equal(resolve(app.commandLine.getSwitchValue('user-data-dir')), resolve(profile));
  for (const key of ['userData', 'sessionData', 'appData', 'downloads', 'temp'])
    app.setPath(key, profile);
  const read = (name) => JSON.parse(readFileSync(join(profile, name + '.json'), 'utf8'));
  const write = (name, data) => writeFileSync(join(profile, name + '.json'), JSON.stringify(data));

  const settings = {
    ...read('settings'),
    recordHistory: false,
    historyLimitItems: 1000,
    logRetentionDays: 0,
    removeCompletedItems: false,
    maxRecentSearches: 25,
    theme: 'light',
    lastNotifiedAppVersion: app.getVersion()
  };
  const file = join(profile, 'settings.json');
  const broken = '{"recordHistory":';
  if (mode === 'reset') write('settings', settings);
  else writeFileSync(file, broken);
  const recent = Array.from({ length: 20 }, (_, i) => ({ provider: 'youtube', query: 'term' + i }));
  write('search', { recent });
  write('export-preferences', {
    lastUsed: { outputFormat: 'mkv' },
    presets: [{ id: 'keep', label: 'Keep', settings: { outputFormat: 'mp3' } }]
  });
  const stamp = new Date().toISOString();
  const rows = Array.from({ length: 600 }, (_, i) => ({
    id: 'row-' + i,
    status: 'completed',
    createdAt: stamp,
    updatedAt: stamp,
    metadata: { requestId: 'id-' + i, title: 'Sample ' + i, url: 'https://example.invalid/' + i },
    exportSettings: { outputFormat: 'mp4' },
    settings
  }));
  write('history', rows);
  write('queue', rows.slice(0, 5));
  mkdirSync(join(profile, 'logs'), { recursive: true });
  const log = join(profile, 'logs', 'old.log');
  writeFileSync(log, 'retained');
  utimesSync(log, 1, 1);
  clipboard.readText = () => '';
  globalThis.fetch = async () => {
    throw Error('Offline fixture');
  };
  const prompts = [];
  dialog.showMessageBox = async (options) => {
    prompts.push(options);
    if (mode === 'retry') write('settings', settings);
    return {
      response: prompts.length > 1 ? 1 : mode === 'retry' ? 0 : mode === 'restore' ? 2 : 1,
      checkboxChecked: false
    };
  };
  delete process.env.COSMO_SMOKE_TEST;
  app
    .whenReady()
    .then(() =>
      session.defaultSession.webRequest.onBeforeRequest((req, done) =>
        done({ cancel: /^https?:/.test(req.url) })
      )
    );
  app.on('browser-window-created', (_, win) => {
    win.show = win.showInactive = () => {};
    const invoke = (source) => win.webContents.executeJavaScript('window.cosmo.' + source);
    const call = async (source) => {
      const result = await invoke(source);
      assert.equal(result.ok, true, source + ' failed');
      return result.data;
    };
    win.webContents.once('did-finish-load', async () => {
      try {
        await delay(300);
        assert.equal(prompts.length, mode === 'reset' ? 0 : 1);
        if (prompts.length) {
          assert.equal(prompts[0].cancelId, 1);
          assert.equal(prompts[0].buttons.length, 3);
        }
        assert.equal(
          await win.webContents.executeJavaScript(
            "'download' in window.cosmo || 'startDownload' in window.cosmo.history"
          ),
          false
        );
        const state = await call('settings.get()');
        assert.equal(state.recordHistory, false);
        assert.equal(state.automaticUpdates, false);
        const old = await call('history.get({offset:0,limit:1})');
        assert.equal(old.storedCount ?? old.totalCount, 600);
        assert.equal((await call('queue.get()')).items.length, 5);
        await call(
          'history.recordFetch(' +
            JSON.stringify({
              metadata: {
                ...old.entries[0].metadata,
                requestId: 'newer',
                title: 'New item',
                url: 'https://example.invalid/newer'
              },
              settings: state,
              exportSettings: old.entries[0].exportSettings,
              status: 'fetched',
              logPath: log
            }) +
            ')'
        );
        if (mode === 'continue') {
          const search = await call('search.getSettings()');
          assert.equal(
            (
              await invoke(
                'search.saveSettings(' +
                  JSON.stringify({ ...search, recent: [{ provider: 'youtube', query: 'new' }] }) +
                  ')'
              )
            ).ok,
            false
          );
          assert.equal((await invoke('settings.update({theme:"light"})')).ok, false);
          assert.equal((await invoke('settings.reset()')).ok, false);
        } else if (mode === 'reset') {
          const before = await call('settings.getExportPreferences()');
          const rename = io.rename;
          for (const name of ['export-preferences', 'settings', 'search']) {
            let failed = false;
            io.rename = async (from, to) => {
              if (!failed && to === join(profile, name + '.json')) {
                failed = true;
                throw Error('Simulated rename failure');
              }
              return rename(from, to);
            };
            try {
              assert.equal(
                (
                  await invoke(
                    name === 'search'
                      ? 'settings.update({maxRecentSearches:5,theme:"dark",recordHistory:true})'
                      : 'settings.reset()'
                  )
                ).ok,
                false
              );
              assert.equal(failed, true);
            } finally {
              io.rename = rename;
            }
            assert.deepEqual(await call('settings.get()'), state);
            assert.equal(nativeTheme.themeSource, 'light');
            assert.deepEqual(await call('settings.getExportPreferences()'), before);
            assert.deepEqual((await call('search.getSettings()')).recent, recent);
            assert.equal(read('settings').recordHistory, false);
            assert.equal(read('export-preferences').lastUsed.outputFormat, 'mkv');
          }
          const ok = await call('settings.reset()');
          assert.equal(ok.settings.maxRecentSearches, 25);
          assert.equal(ok.settings.removeCompletedItems, false);
          assert.deepEqual(ok.exportPreferences.presets, before.presets);
          await call('settings.update({automaticUpdates:false})');
        }
        app.once('will-quit', () => {
          assert.deepEqual(
            read('history')
              .map((r) => r.id)
              .sort(),
            rows.map((r) => r.id).sort()
          );
          assert.equal(read('queue').length, 5);
          assert.deepEqual(read('search').recent, recent);
          assert.equal(readFileSync(log, 'utf8'), 'retained');
          if (mode === 'continue') assert.equal(readFileSync(file, 'utf8'), broken);
          if (mode === 'retry') assert.equal(read('settings').historyLimitItems, 1000);
          if (mode === 'restore') {
            const backup = readdirSync(profile).find((n) => n.startsWith('settings.json.corrupt-'));
            assert.ok(backup);
            assert.equal(readFileSync(join(profile, backup), 'utf8'), broken);
            assert.equal(read('settings').recordHistory, false);
          }
          write('verified', { ok: true });
          console.log('Settings fixture passed', mode);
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
