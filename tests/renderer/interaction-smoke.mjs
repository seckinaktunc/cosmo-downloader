/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Runs only in the offscreen production renderer created by queue-smoke.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { exerciseMedia, exerciseAnnouncements } from './media-interactions.mjs';

async function exerciseEngineUpdate({ ipcMain, run, wait }) {
  const actions = [];
  ipcMain.handle('updates:check-now', () => {
    actions.push('app-check');
    return { ok: true, data: { status: 'not_available' } };
  });
  ipcMain.handle('updates:check-engine', (_, action) => {
    actions.push(action);
    const data =
      action === 'install'
        ? { status: 'updated', currentVersion: '2026.12.12' }
        : { status: 'available', currentVersion: '2026.12.01', latestVersion: '2026.12.12' };
    return { ok: true, data };
  });
  // An engine-only update must not download or restart the app.
  for (const channel of ['updates:download', 'updates:install'])
    ipcMain.handle(channel, () => {
      actions.push(channel);
      return { ok: false, error: { message: 'Unexpected app update' } };
    });
  const button = (label) =>
    `Array.from(document.querySelectorAll("header button")).find(b=>b.textContent==="${label}")`;
  await run(button('Check for updates') + '.click()');
  await wait(
    'document.body.innerText.includes("An update is available for yt-dlp.")',
    'Missing engine update'
  );
  assert.deepEqual(actions.toSorted(), ['app-check', 'check']);
  await run(button('Update now') + '.click()');
  await wait(
    'document.body.innerText.includes("Everything is up to date.")',
    'Stale engine status'
  );
  assert.deepEqual(actions.toSorted(), ['app-check', 'check', 'install']);
  console.log('Manual engine check and isolated install request passed');
}

export async function exerciseRenderer({
  web,
  ipcMain,
  items,
  settings,
  snapshot,
  run,
  wait,
  item,
  list
}) {
  const saves = [];
  let preferenceWrites = 0;
  let summaries = 0;
  let cached = 1048576;
  let sprites = 0;
  const ok = (data) => ({ ok: true, data });
  const { app } = await import('electron');
  ipcMain.handle('logs:latest', () => ok(null));
  ipcMain.handle('queue:update-export-settings', (_, { itemId, exportSettings }) => {
    saves.push({ itemId, ...exportSettings });
    if (itemId === 'q0')
      return { ok: false, error: { code: 'PROCESS_FAILED', message: 'Rejected correction' } };
    const row = items.find((row) => row.id === itemId);
    row.exportSettings = exportSettings;
    return ok(row);
  });
  ipcMain.handle('settings:save-export-preferences', (_, value) => {
    preferenceWrites++;
    return ok(value);
  });
  ipcMain.removeHandler('video:get-cache-summary');
  ipcMain.handle('video:get-cache-summary', () => {
    summaries++;
    return ok({ sizeBytes: cached, hasClearableEntries: cached > 0 });
  });
  ipcMain.handle('video:clear-cache', () => {
    cached = 0;
    return ok({ sizeBytes: 0, hasClearableEntries: false });
  });
  ipcMain.handle('video:fetch-scrub-preview-fragment', async (_, { url }) => {
    sprites++;
    if (url.endsWith('/9')) await delay(200);
    return ok({
      dataUrl:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII='
    });
  });
  for (const [i, row] of items.slice(0, 4).entries()) {
    row.metadata.duration = 300;
    row.metadata.scrubPreview = {
      tileWidth: 160,
      tileHeight: 90,
      rows: 1,
      columns: 1,
      frameRate: 1 / 30,
      frameStepSeconds: 30,
      totalDurationSeconds: 300,
      fragments: Array.from({ length: 10 }, (_, j) => ({
        url: 'https://example.invalid/' + i + '/' + j,
        durationSeconds: 30,
        frameCount: 1
      }))
    };
  }
  items[4].metadata.thumbnail = 'https://example.invalid/blocked.png';
  web.debugger.attach();
  const send = (method, params) => web.debugger.sendCommand(method, params);
  // Count commits without loading React development builds or exposing app internals.
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source:
      'window.commits=0; window.__REACT_DEVTOOLS_GLOBAL_HOOK__={supportsFiber:true, inject:()=>1, onCommitFiberRoot(){window.commits++}, onCommitFiberUnmount(){}}'
  });
  const sample = async () => {
    await send('HeapProfiler.collectGarbage');
    const { usedSize } = await send('Runtime.getHeapUsage');
    const { nodes, jsEventListeners } = await send('Memory.getDOMCounters');
    const process = app.getAppMetrics().find((row) => row.pid === web.getOSProcessId());
    return {
      usedSize,
      nodes,
      jsEventListeners,
      workingSetKiB: process?.memory.workingSetSize,
      commits: await run('window.commits')
    };
  };
  const mouse = async (type, x, y, buttons = 1) =>
    send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: buttons || type === 'mouseReleased' ? 'left' : 'none',
      buttons,
      clickCount: type === 'mouseMoved' ? 0 : 1
    });
  const track = (label) =>
    run(
      'document.querySelector(\'[role=slider][aria-label="' +
        label +
        "\"]').closest('[data-slot=slider]').getBoundingClientRect().toJSON()"
    );
  const click = (id) => run(item(id) + ".querySelector('button').click()");
  const tab = async (i) => {
    const el = 'document.querySelectorAll("[role=tab]")[' + i + ']';
    await run(
      el +
        ".focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))"
    );
    await wait(el + ".ariaSelected==='true'", 'Tab activation failed at ' + i);
  };
  const load = async (locale) => {
    settings.lastMediaTab = 'queue';
    settings.interfaceLanguage = locale;
    await web.loadFile(resolve('out/renderer/index.html'));
    await wait(
      item(1) + ' !== null && document.documentElement.lang==="' + locale.replace('_', '-') + '"',
      'Queue or locale did not load'
    );
    await run('document.fonts.ready.then(()=>true)');
  };
  await load('en_US');
  await wait(
    item(4) + '.querySelector("[data-slot=thumbnail] svg") !== null',
    'Missing broken thumbnail fallback'
  );
  await click(0);
  await wait('document.body.innerText.includes("Rejected correction")', 'Missing save error');
  await delay(350);
  assert.equal(saves.length, 1, 'A rejected automatic correction was retried');
  await click(1);
  await wait("document.body.innerText.includes('05:00')", 'Missing duration');
  const b = await track('Audio bitrate');
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2;
  const before = await sample();
  await mouse('mousePressed', x, y);
  for (let i = 0; i < 12; i++) await mouse('mouseMoved', x + i, y);
  await mouse('mouseMoved', x + b.width / 4, y);
  await mouse('mouseReleased', x + b.width / 4, y, 0);
  await wait(
    "document.querySelector('[aria-label=\"Audio bitrate\"]').getAttribute('aria-valuetext')?.includes('256')",
    'Incorrect final slider value'
  );
  await run('document.querySelector(\'[role=slider][aria-label="Audio bitrate"]\').focus()');
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'ArrowLeft',
    code: 'ArrowLeft',
    windowsVirtualKeyCode: 37
  });
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'ArrowLeft',
    code: 'ArrowLeft',
    windowsVirtualKeyCode: 37
  });
  await wait(
    "document.querySelector('[aria-label=\"Audio bitrate\"]').getAttribute('aria-valuetext')?.includes('192')",
    'Slider keyboard step failed'
  );
  assert.deepEqual(
    saves.filter((s) => s.audioBitrate !== 'auto').map((s) => s.audioBitrate),
    [192, 256, 192]
  );
  assert.equal(preferenceWrites, 3);
  // Let Chromium lose capture part way through a drag. Further moves within
  // the same tick and stray events after release must not persist more values.
  await run(
    'window.addEventListener("pointerdown",e=>{window.dragId=e.pointerId},{once:true,capture:true})'
  );
  await mouse('mousePressed', x, y);
  await run(
    `document.querySelector('[aria-label="Audio bitrate"]').closest('[data-slot=slider]').releasePointerCapture(window.dragId)`
  );
  await mouse('mouseMoved', x + 5, y);
  await mouse('mouseReleased', x + 5, y, 0);
  await mouse('mouseMoved', x + 95, y, 0);
  await run('new Promise(done=>requestAnimationFrame(()=>done(true)))');
  assert.equal(preferenceWrites, 4);
  console.log(
    'Rejection, pointer and keyboard writes',
    saves.length,
    preferenceWrites,
    'React commits',
    (await run('window.commits')) - before.commits
  );
  const preview = 'document.querySelector("[data-slot=duration-preview]")';
  const initial = await sample();
  for (let i = 0; i < 20; i++) {
    const id = (i % 3) + 1;
    if (i) await click(id);
    await wait(
      'document.querySelector("[data-slot=app-bottom-bar]").innerText.includes("Item ' + id + '")',
      'Selection mismatch'
    );
    const r = await track('Start');
    await mouse('mouseMoved', r.x + 8, r.y + 4, 0);
    await wait(preview + ' !== null', 'No scrub preview');
    await mouse('mouseMoved', r.right - 8, r.y + 4, 0);
    await mouse('mouseMoved', r.x, r.y + 45, 0);
    await wait(preview + ' === null', 'Scrub preview did not close');
  }
  await delay(250);
  assert.equal(await run(preview + ' === null'), true);
  console.log('20 storyboard cycles', { sprites, initial, final: await sample() });
  const toggle = 'document.getElementById("media-overview-toggle")';
  const escape = async () => {
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27
    });
  };
  for (let i = 0; i < 5; i++) {
    await run(toggle + '.click()');
    await wait(
      "document.activeElement.closest('#media-overview')!==null",
      'Overview did not receive focus'
    );
    await escape();
    await wait('document.activeElement===' + toggle, 'Focus was lost on Escape');
  }
  const summaryStart = summaries;
  await tab(3);
  await wait('document.body.innerText.includes("1.0 MB")', 'Cache summary not refreshed');
  await exerciseEngineUpdate({ ipcMain, run, wait });
  const clear = 'document.querySelector("button[aria-label=\\"Clear cache\\"]")';
  await run(clear + '.focus();document.activeElement.click()');
  await wait(
    "document.activeElement.closest('[role=alertdialog]')!==null",
    'Dialog did not receive focus'
  );
  await escape();
  await wait('document.activeElement===' + clear, 'Dismissed dialog did not return focus');
  assert.ok(cached);
  await run(clear + '.click()');
  const confirm = 'document.querySelector("[role=alertdialog] button[data-variant=destructive]")';
  await wait(confirm + ' !== null', 'No clear action');
  await run(confirm + '.click()');
  await wait(clear + '.disabled', 'Clearable entries survived clear');
  assert.equal(cached, 0);
  cached = 2097152;
  await wait('document.body.innerText.includes("2.0 MB")', 'Cache poll missed new entries');
  cached = 0;
  await wait(clear + '.disabled', 'Cache eviction did not disable Clear');
  await delay(1120);
  assert.ok(summaries > summaryStart);
  await tab(4);
  await tab(2);
  await tab(1);
  await tab(0);
  const stopped = summaries;
  await delay(1120);
  assert.equal(summaries, stopped, 'Cache poll survived tab exit');
  console.log('Cache summary polls while open', stopped - summaryStart);
  await load('en_US');
  await wait(item(1) + ' !== null', 'Queue did not survive reload');
  await click(1);
  await wait(
    "document.querySelector('[aria-label=\"Audio bitrate\"]').getAttribute('aria-valuetext')?.includes('192')",
    'Saved slider setting lost on reload'
  );
  await profileQueue({ web, run, wait, sample, list, item, items, snapshot, mouse });
  for (const locale of ['tr_TR', 'zh_CN', 'en_US']) {
    const strings = JSON.parse(readFileSync('src/renderer/src/i18n/' + locale + '.json', 'utf8'));
    settings.theme = locale === 'tr_TR' ? 'light' : 'dark';
    await load(locale);
    const ax = async () =>
      (await send('Accessibility.getFullAXTree')).nodes.filter((n) => !n.ignored);
    const tree = await ax();
    const tabs = tree.filter((n) => n.role.value === 'tab');
    assert.equal(tabs.length, 5);
    assert.ok(tabs.every((n) => n.name?.value));
    assert.ok(tree.some((n) => n.role.value === 'button' && n.name?.value === strings.actions.pin));
    assert.ok(
      tree.some(
        (n) =>
          n.role.value === 'radio' &&
          n.properties.some((p) => p.name === 'disabled' && p.value.value === true)
      )
    );
    await exerciseAnnouncements({ items, item, run, wait, strings });
    const compact = 'document.querySelectorAll("header button[aria-pressed]")[1]';
    const buttonBox = await run(compact + '.getBoundingClientRect().toJSON()');
    await mouse(
      'mouseMoved',
      buttonBox.x + buttonBox.width / 2,
      buttonBox.y + buttonBox.height / 2,
      0
    );
    await wait(
      "Array.from(document.querySelectorAll('[role=tooltip]')).some(el=>el.textContent.includes(" +
        JSON.stringify(strings.actions.compactMode) +
        '))',
      'Compact mode tooltip was not localized'
    );
    await mouse('mouseMoved', 1, 1, 0);
    for (const pressed of [true, false]) {
      await run(compact + '.click()');
      await wait(
        compact + '.getAttribute("aria-pressed")==="' + pressed + '"',
        'Missing compact state'
      );
      const controls = await ax();
      const button = controls.find(
        (n) => n.name?.value === strings.actions.compactMode && n.role.value === 'button'
      );
      assert.equal(
        String(button?.properties.find((p) => p.name === 'pressed')?.value.value),
        String(pressed)
      );
    }
    console.log(
      'Language and accessible tabs',
      locale,
      tabs.map((n) => n.name.value)
    );
  }
  await exerciseMedia({
    web,
    ipcMain,
    items,
    settings,
    snapshot,
    run,
    wait,
    item,
    sample,
    send,
    mouse,
    tab,
    load
  });
  web.debugger.detach();
}
async function profileQueue({ web, run, wait, sample, list, item, items, snapshot, mouse }) {
  const rows = list + ".querySelectorAll('[role=listitem]').length";
  for (const size of [100, 500, 1000, 5000]) {
    const start = performance.now();
    const page = Array.from({ length: size }, (_, i) =>
      i >= items.length
        ? { ...items[9], id: 'q' + i, metadata: { ...items[9].metadata, title: 'Item ' + i } }
        : i < 5
          ? { ...items[i], status: 'active' }
          : items[i]
    );
    web.send('queue:snapshot', { ...snapshot, paused: false, items: page, activeItemId: 'q0' });
    await wait(
      item(0) + '?.getAttribute("aria-setsize")==="' + size + '"',
      'Queue snapshot missed'
    );
    const firstVisibleMs = performance.now() - start;
    const mounted = await run(rows);
    assert.ok(mounted > 0 && mounted < 70);
    const baseline = await sample();
    let bytes = 0;
    for (let i = 0; i < 100; i++) {
      const update = {
        itemId: 'q' + (i % 5),
        progress: {
          stage: 'downloading',
          stageLabel: 'Downloading',
          percentage: 1 + Math.floor(i / 5)
        }
      };
      bytes += Buffer.byteLength(JSON.stringify(update));
      web.send('queue:progress', update);
      if (i % 10 === 9) await delay(20);
    }
    await wait(item(0) + '.innerText.includes("20%")', 'Final row progress missing');
    await run(
      item(1) + ".querySelector('button').focus();" + list + '.scrollTop=' + list + '.scrollHeight'
    );
    await wait(item(size - 1) + ' !== null', 'Empty end of queue');
    assert.equal(await run(item(1) + '.contains(document.activeElement)'), true);
    await run(list + '.scrollTop=0');
    await wait(item(0) + ' !== null', 'Empty start of queue');
    const settled = await sample();
    web.send('queue:snapshot', { items: [], paused: true });
    await wait(item(0) + ' === null', 'Queue did not clear');
    console.log('Queue measurement', {
      size,
      mounted,
      firstVisibleMs,
      bytes,
      commits: settled.commits - baseline.commits,
      heap: settled.usedSize,
      cleared: (await sample()).usedSize
    });
  }
  web.send('queue:snapshot', snapshot);
  await wait(item(2) + ' !== null', 'Queue did not reload');
  const box = await run(item(1) + '.querySelector("button").getBoundingClientRect().toJSON()');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await mouse('mousePressed', x, y);
  await mouse('mouseMoved', x, y + 18);
  await wait(item(1) + '.hasAttribute("data-dragging")', 'Pointer reorder did not start');
  const step = await run(
    item(2) + '.getBoundingClientRect().top-' + item(1) + '.getBoundingClientRect().top'
  );
  await mouse('mouseMoved', x, y + step - 5);
  await mouse('mouseMoved', x, y + step);
  await wait(item(1) + '.textContent.includes("#3")', 'Pointer preview missing');
  await mouse('mouseReleased', x, y + step, 0);
  await wait(item(1) + '.getAttribute("aria-posinset")==="3"', 'Pointer reorder lost');
}
