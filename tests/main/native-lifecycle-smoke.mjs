/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Exercise shutdown with real child handles but no remote sources or browser profile.
// The second run imports just the resulting fixture files into a new test profile.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import io from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!process.versions.electron) {
  const { runSmoke, smokeTarget } = await import('../../scripts/verify-smoke.mjs');
  const saved = new Map();
  for (const mode of ['active', 'restore']) {
    await runSmoke({
      ...smokeTarget(false),
      entry: fileURLToPath(import.meta.url),
      env: { ...process.env, COSMO_NATIVE_MODE: mode, COSMO_FIXTURE_NODE: process.execPath },
      spawnProcess(command, args, options) {
        const profile = options.env.COSMO_SMOKE_PROFILE;
        for (const [name, data] of saved) writeFileSync(join(profile, name), data, { flag: 'wx' });
        const child = childProcess.spawn(command, args, options);
        if (mode === 'active')
          child.once('close', (code) => {
            if (code === 0)
              for (const name of ['history.json', 'queue.json'])
                saved.set(name, readFileSync(join(profile, name)));
          });
        return child;
      }
    });
  }
  console.log('Hidden clipboard polling, active child shutdown and restart passed.');
} else {
  const { app, clipboard, session } = await import('electron');
  const profile = process.env.COSMO_SMOKE_PROFILE;
  assert.ok(profile && /^cosmo-smoke-[a-z0-9]+$/i.test(basename(profile)));
  assert.equal(resolve(app.commandLine.getSwitchValue('user-data-dir')), resolve(profile));
  for (const key of ['userData', 'sessionData', 'appData', 'downloads', 'temp'])
    app.setPath(key, profile);
  const active = process.env.COSMO_NATIVE_MODE === 'active';
  const read = (name) => JSON.parse(readFileSync(join(profile, name + '.json'), 'utf8'));
  const write = (name, data) => writeFileSync(join(profile, name + '.json'), JSON.stringify(data));
  const settings = {
    ...read('settings'),
    clipboardPrefetchEnabled: active,
    autoPasteLinks: !active,
    cookiesBrowser: 'none',
    recordHistory: true,
    simultaneousDownloads: 1
  };
  write('settings', settings);
  if (active)
    write(
      'queue',
      [0, 1].map((i) => ({
        id: 'job' + i,
        status: 'pending',
        settings,
        metadata: { requestId: 'req' + i, title: 'sample', url: 'https://example.test/job' + i },
        exportSettings: { outputFormat: 'mp3' }
      }))
    );
  let value = 'https://example.test/baseline';
  let reads = 0;
  clipboard.readText = async () => {
    reads++;
    return value;
  };
  globalThis.fetch = async () => {
    throw Error('Offline fixture');
  };
  app
    .whenReady()
    .then(() =>
      session.defaultSession.webRequest.onBeforeRequest((request, done) =>
        done({ cancel: /^https?:/.test(request.url) })
      )
    );

  // Only the media process is replaced. Cosmo remains responsible for killing
  // the correct PID, draining all handles and flushing the terminal states.
  const { spawn } = childProcess;
  const startChild = (script, options = {}) =>
    spawn(process.env.COSMO_FIXTURE_NODE, ['-e', script], { ...options, windowsHide: true });
  const waiting = 'setTimeout(()=>process.exit(2),25000)';
  const children = [];
  const launched = [];
  const unrelated = active ? startChild(waiting) : null;
  childProcess.spawn = (file, args, options) => {
    if (!/^yt-dlp(\.exe)?$/i.test(basename(file))) return spawn(file, args, options);
    assert.ok(!args.includes('--cookies-from-browser'));
    const route = new URL(args.at(-1)).pathname;
    launched.push(route);
    const script =
      route === '/hidden' || route === '/minimized'
        ? 'console.log(JSON.stringify({title:"Sample",formats:[]}))'
        : waiting;
    const child = startChild(script, options);
    children.push(child);
    return child;
  };
  const waitFor = async (condition) => {
    const end = Date.now() + 6000;
    while (!(await condition())) {
      assert.ok(Date.now() < end, 'Timed out waiting for fixture');
      await delay(25);
    }
  };
  let verified = false;
  app.once('will-quit', () => {
    assert.ok(verified);
    if (active) {
      assert.equal(launched.length, 4);
      for (const child of children) {
        assert.ok(child.pid && (child.exitCode !== null || child.signalCode !== null));
        assert.ok(child.stdout.destroyed && child.stderr.destroyed);
      }
      assert.equal(unrelated.exitCode, null);
      assert.equal(unrelated.signalCode, null);
      unrelated.kill();
      assert.ok(!readdirSync(profile).some((name) => name.startsWith('.cosmo-')));
      assert.deepEqual(
        read('history').map((row) => row.status),
        ['cancelled']
      );
      assert.deepEqual(
        read('queue').map((row) => row.status),
        ['paused', 'pending']
      );
    }
    write('verified', { ok: true });
  });
  app.on('browser-window-created', (_, win) => {
    win.show = win.showInactive = () => {};
    const call = async (source) => {
      const result = await win.webContents.executeJavaScript('window.cosmo.' + source);
      assert.ok(result.ok, source + ' failed');
      return result.data;
    };
    win.webContents.once('did-finish-load', async () => {
      try {
        if (active) {
          assert.ok(!win.isVisible());
          await waitFor(() => reads >= 3);
          assert.deepEqual(launched, []);
          value = 'https://example.test/hidden';
          await waitFor(() => launched.includes('/hidden'));
          await waitFor(() => children[0].exitCode !== null);
          // Simulate the minimized signal without showing a real window.
          win.isMinimized = () => true;
          value = 'https://example.test/minimized';
          await waitFor(() => launched.includes('/minimized'));
          await waitFor(() => children[1].exitCode !== null);
          // Hold an unrelated save open through the debounce. Revocation
          // must take effect before its own disk write reaches the queue.
          const rename = io.rename;
          const hold = Promise.withResolvers();
          let blocked = false;
          io.rename = async (from, to) => {
            if (to === join(profile, 'settings.json')) {
              blocked = true;
              await hold.promise;
            }
            return rename(from, to);
          };
          const earlier = call('settings.update({taskbarProgress:false})');
          let revoke;
          try {
            await waitFor(() => blocked);
            const previous = reads;
            value = 'https://example.test/pending';
            await waitFor(() => reads > previous);
            revoke = call('settings.update({clipboardPrefetchEnabled:false})');
            await delay(900);
            assert.deepEqual(launched, ['/hidden', '/minimized']);
          } finally {
            io.rename = rename;
            hold.resolve();
          }
          await Promise.all([earlier, revoke]);
          await call('settings.update({clipboardPrefetchEnabled:true})');
          await delay(1200);
          assert.deepEqual(launched, ['/hidden', '/minimized']);
          value = 'https://example.test/stalled';
          await waitFor(() => launched.includes('/stalled'));
          await call('queue.start()');
          await waitFor(() => launched.includes('/job0'));
          assert.ok(children.slice(-2).every((child) => child.pid && child.exitCode === null));
        } else {
          const { entries } = await call('history.get({offset:0,limit:10})');
          assert.deepEqual(
            entries.map((row) => row.status),
            ['cancelled']
          );
          const { items } = await call('queue.get()');
          assert.deepEqual(
            items.map((row) => row.status),
            ['paused', 'pending']
          );
          const run = (source) => win.webContents.executeJavaScript(source);
          const input = "document.getElementById('inline-end-input')";
          await waitFor(async () => (await run('!!' + input)) && reads >= 3);
          await run(
            'window.copied=[]; window.cosmo.clipboard.onLink(link => window.copied.push(link)); true'
          );
          await call('settings.update({autoPasteLinks:false})');
          value = 'https://example.test/while-disabled';
          await call('settings.update({autoPasteLinks:true})');
          await delay(1200);
          assert.deepEqual(await run('window.copied'), []);
          await run(input + '.focus()');
          assert.ok(await run('document.activeElement===' + input));
          value = 'https://example.test/focused';
          await waitFor(async () => (await run('window.copied.at(-1)')) === value);
          assert.equal(await run(input + '.value'), '');
          await run(input + '.blur()');
          value = 'https://example.test/unfocused';
          await waitFor(async () => (await run(input + '.value')) === value);
          assert.deepEqual(launched, []);
        }
        verified = true;
        app.quit();
        app.quit();
      } catch (error) {
        unrelated?.kill();
        for (const child of children) if (child.exitCode === null) child.kill();
        console.error(error);
        app.exit(1);
      }
    });
  });
  delete process.env.COSMO_SMOKE_TEST;
  await import(pathToFileURL(resolve('out/main/index.js')).href);
}
