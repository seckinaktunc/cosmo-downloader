/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Synthetic IPC only. The offscreen renderer uses a disposable profile and blocked network.
import assert from 'node:assert/strict';
import { join, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const ok = (data) => ({ ok: true, data });
const row = (i) => 'document.querySelector("[data-history-id=h' + i + ']")';
const historyList = 'document.querySelector(\'[role=list][aria-label="History"]\')';
const box = 'document.querySelector("input[role=combobox]")';
const compact = 'document.querySelectorAll("header button[aria-pressed]")[1]';
async function key(send, key, code, windowsVirtualKeyCode, modifiers = 0) {
  for (const type of ['keyDown', 'keyUp'])
    await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers });
}

export async function exerciseAnnouncements({ items, item, run, wait, strings }) {
  const d = strings.queue.drag;
  const button = (index) => item(items[index].id.slice(1)) + '.querySelector("button")';
  const activate = async () => run(button(5) + '.focus()');
  const press = async (code) =>
    run(
      'document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{code:"' +
        code +
        '",key:"' +
        code +
        '",bubbles:true,cancelable:true}))'
    );
  const check = (message, position, quantity = 1) => {
    const text = message
      .replace('{{position}}', position)
      .replace('{{quantity}}', quantity)
      .replace('{{total}}', items.length);
    return wait(
      'Array.from(document.querySelectorAll("[role=status]")).some(n => n.textContent===' +
        JSON.stringify(text) +
        ')',
      'Missing announcement ' + text
    );
  };
  assert.ok(
    await run(
      button(5) +
        '.getAttribute("aria-describedby").split(" ").some(id=>document.getElementById(id)?.textContent===' +
        JSON.stringify(d.instructions) +
        ')'
    )
  );
  assert.equal(await run(button(5) + '.ariaRoleDescription'), d.role);
  await activate();
  await press('Space');
  await check(d.start, 6);
  await press('ArrowDown');
  await check(d.move, 7);
  await press('Space');
  await check(d.drop, 7);
  for (const index of [5, 8])
    await run(
      button(index) + '.dispatchEvent(new MouseEvent("click",{ctrlKey:true,bubbles:true}))'
    );
  await activate();
  await press('Space');
  await check(d.start, 6, 2);
  await press('ArrowDown');
  await check(d.move, 7);
  await press('Escape');
  await check(d.cancel);
}

async function exerciseEdits({ ipcMain, settings, items, send, run, wait, load }) {
  const records = [],
    dispatched = [],
    cancelled = [],
    queued = [];
  let finish;
  ipcMain.removeHandler('video:fetch-metadata');
  ipcMain.removeHandler('queue:add');
  ipcMain.handle('queue:add', (_, req) => {
    queued.push(req);
    return ok(null);
  });
  ipcMain.handle('video:fetch-metadata', (_, req) => {
    dispatched.push(req.requestId);
    return new Promise((resolve) => {
      finish = () =>
        resolve({
          result: ok({ ...items[9].metadata, requestId: req.requestId, title: 'Stale result' }),
          logPath: 'mock.log'
        });
    });
  });
  ipcMain.handle('video:cancel-metadata', (_, req) => {
    cancelled.push(req.requestId);
    return ok(null);
  });
  ipcMain.handle('history:record-fetch', (_, req) => {
    records.push(req);
    return ok(null);
  });
  settings.recordHistory = true;
  await load('en_US');
  const replace = async (text) => {
    await run(box + '.focus();' + box + '.select()');
    await send('Input.insertText', { text });
    await wait(box + '.value===' + JSON.stringify(text), 'Text did not update');
  };
  const edits = [
    () => key(send, 'Backspace', 'Backspace', 8),
    // Simulate the browser input event without overwriting the system clipboard.
    () =>
      run(
        'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(' +
          box +
          ',"");' +
          box +
          '.dispatchEvent(new InputEvent("input",{inputType:"deleteByCut",bubbles:true}))'
      ),
    () =>
      run(
        box +
          '.closest("[data-slot=input-group]").querySelector(\'button[aria-label="Clear"]\').click()'
      ),
    () => replace('xy'),
    async () => {
      await send('Input.imeSetComposition', { text: '文', selectionStart: 1, selectionEnd: 1 });
      await send('Input.insertText', { text: '文' });
    }
  ];
  for (const inFlight of [false, true]) {
    for (const [index, edit] of edits.entries()) {
      await replace('https://example.invalid/' + inFlight + '-' + index);
      if (inFlight) {
        for (let i = 0; i < 60 && dispatched.length <= index; i++) await delay(30);
        assert.equal(dispatched.length, index + 1);
      }
      await run(box + '.select()');
      await edit();
      await wait(box + '.value.length < 3', 'Old URL restored');
      if (inFlight) {
        finish();
        await delay(60);
        assert.deepEqual(cancelled, dispatched);
      } else {
        await delay(720);
        assert.equal(dispatched.length, 0);
      }
      assert.equal(await run('document.body.innerText.includes("Stale result")'), false);
      assert.deepEqual(records, []);
      assert.deepEqual(queued, []);
    }
  }
  settings.recordHistory = false;
  console.log('Committed link edits passed before and during dispatch');
}

async function exerciseFocus({ send, run, wait, mouse, opened }) {
  await mouse('mouseMoved', 1, 1, 0);
  const labels = ['Open Media', 'Open Folder', 'Requeue', 'Remove'];
  const tab = async (label, back = false) => {
    await key(send, 'Tab', 'Tab', 9, back ? 8 : 0);
    await wait(
      row(1) +
        '?.contains(document.activeElement) && document.activeElement.ariaLabel===' +
        JSON.stringify(label),
      'Lost keyboard focus on ' + label
    );
    assert.equal(
      await run(
        'document.activeElement.checkVisibility({opacityProperty:true,visibilityProperty:true})'
      ),
      true
    );
  };
  for (const duration of [90, 800]) {
    await run(row(1) + '.querySelector("button").focus()');
    await delay(duration);
    for (const label of labels) await tab(label);
    for (const label of labels.slice(0, -1).reverse()) await tab(label, true);
    await key(send, ' ', 'Space', 32);
    await delay(70);
  }
  assert.deepEqual(opened, ['h1', 'h1']);
}

async function exerciseDestinations({
  run,
  wait,
  load,
  settings,
  items,
  item,
  tab,
  removed,
  send
}) {
  const choose = 'document.querySelector(\'button[aria-label="Choose location"]\')';
  const path = join(settings.defaultDownloadLocation, 'exports');
  const check = async (expectFolder) => {
    const directory = expectFolder ? join(path, 'Song') : path;
    await wait(
      choose + '?.textContent.trim()===' + JSON.stringify(directory),
      'Wrong expanded folder'
    );
    await run(compact + '.click()');
    await wait(
      choose.replace('button[', 'button[aria-description][') +
        '?.ariaDescription===' +
        JSON.stringify(directory + sep),
      'Wrong compact folder'
    );
    await run(compact + '.click()');
    await wait(compact + '.ariaPressed==="false"', 'Could not exit compact');
    await wait(
      choose + '?.textContent.trim()===' + JSON.stringify(directory),
      'Folder changed after toggle'
    );
  };
  const movie = items.find((i) => i.id === 'q1');
  const song = items.find((i) => i.id === 'q2');
  movie.metadata = { ...song.metadata, title: 'Movie' };
  movie.exportSettings = {
    ...song.exportSettings,
    outputFormat: 'mp4',
    savePath: join(path, 'Movie.mp4')
  };
  items.splice(items.indexOf(movie), 1);
  items.unshift(movie);
  for (const expectFolder of [false, true]) {
    settings.createFolderPerDownload = !expectFolder;
    song.settings = { ...settings, createFolderPerDownload: expectFolder };
    await load('en_US');
    await run(item(2) + '.querySelector("button").click()');
    await check(expectFolder);
    // Editing the search draft preserves the deliberate selection.
    await run(box + '.focus();' + box + '.select()');
    await key(send, 'Backspace', 'Backspace', 8);
    assert.equal(await run(item(2) + '.querySelector("button").ariaCurrent'), 'true');
  }
  await tab(1);
  await wait(row(0) + ' !== null', 'Missing history');
  await run(row(0) + '.querySelector("button").click()');
  await check(true);
  const unqueue =
    'Array.from(document.querySelectorAll("#media-overview button")).find(el=>el.textContent==="Unqueue")';
  await run('document.getElementById("media-overview-toggle").click()');
  await wait('!!' + unqueue, 'Missing Unqueue for matching export');
  await run(unqueue + '.click()');
  await wait('!' + unqueue, 'Unrelated sibling was still available for Unqueue');
  assert.deepEqual(removed, ['q2']);
  await run('document.getElementById("media-overview-toggle").click()');
  await run(row(1) + '.querySelector("button").click()');
  await wait(
    'document.querySelector(\'button[aria-label="Open download folder"]\')?.textContent.includes("Finished")',
    'Stored completed path not used'
  );
}

async function exerciseHistory({ web, run, wait, sample, entries, send, ipcMain }) {
  const list = historyList;
  const hit = entries[90];
  const empty = { items: [], hasMore: false };
  ipcMain.handle('search:local', () =>
    ok({
      queue: empty,
      history: {
        items: [
          {
            id: hit.id,
            source: 'history',
            status: hit.status,
            title: hit.metadata.title,
            url: hit.metadata.url
          }
        ],
        hasMore: false
      },
      queued: [],
      downloaded: []
    })
  );
  ipcMain.handle('search:online', () => ok(empty));
  ipcMain.handle('search:cancel', () => ok(null));
  ipcMain.handle('search:save-settings', (_, value) => ok(value));
  await run(box + '.focus();' + box + '.select()');
  await send('Input.insertText', { text: 'History 90' });
  const option =
    'Array.from(document.querySelectorAll("[role=option]")).find(el=>el.textContent.includes("History 90"))';
  await wait('!!' + option, 'Could not find off-page history result');
  await run(option + '.click()');
  await wait(
    row(90) + '?.querySelector("button").ariaCurrent==="true"',
    'Off-page selection missing'
  );
  assert.equal(await run(row(89) + '===null'), true);
  const mounted = list + '.querySelectorAll("[role=listitem]").length';
  const select = (i) =>
    run(
      row(i) +
        '.querySelector("button").dispatchEvent(new MouseEvent("click",{ctrlKey:true,bubbles:true}))'
    );
  await select(0);
  await select(2);
  await run(row(1) + '.querySelector("button").focus()');
  await wait(
    row(1) + '.querySelector("[data-slot=thumbnail] img")?.naturalWidth===1',
    'Synthetic thumbnail failed to decode'
  );
  const start = await sample();
  let loaded = 10;
  // The full trace can take more than a minute on a busy Windows host.
  const sizes = process.env.COSMO_HISTORY_PROFILE === '1' ? [100, 500, 1000, 5000] : [100];
  for (const size of sizes) {
    // Exercise real ten-row sentinel requests. Use a frame loop so the large
    // trace measures rendering and IPC, independent of the polling interval.
    const trace = await run(
      '(async()=>{const list=' +
        list +
        '; const frames=[];let last=performance.now();for(let i=0;i<3000;i++){list.scrollTop=list.scrollHeight; await new Promise(requestAnimationFrame);const now=performance.now();frames.push(now-last);last=now;if(' +
        row(size - 1) +
        ')break;}return frames.sort((a,b)=>a-b)})()'
    );
    await wait(row(size - 1) + ' !== null', 'Paging stopped before ' + size);
    loaded = size;
    const count = await run(mounted);
    assert.ok(count > 0 && count < 70);
    assert.ok(await run(row(1) + '.contains(document.activeElement)'));
    const metrics = await sample();
    console.log('History paging', {
      size,
      count,
      heap: metrics.usedSize,
      nodes: metrics.nodes,
      commits: metrics.commits - start.commits,
      frames: trace.length,
      p95ms: trace[Math.floor(trace.length * 0.95)]
    });
  }
  await run(list + '.scrollTop=' + list + '.scrollHeight/2');
  const middle = loaded / 2;
  await wait(row(middle) + ' !== null', 'Missing middle after jump');
  const top = row(middle) + '.getBoundingClientRect().top';
  const anchor = await run(top);
  entries.unshift({ ...entries[1], id: 'completion' });
  web.send('history:changed', { totalCount: entries.length });
  await wait(
    row(middle) + '?.getAttribute("aria-posinset")==="' + (middle + 2) + '"',
    'Missing completion'
  );
  await delay(100);
  assert.ok(
    Math.abs((await run(top)) - anchor) < 2,
    'Scrolled away from visible item after completion'
  );
  await run(list + '.scrollTop=0');
  await wait(row(0) + ' !== null', 'Missing first selection');
  for (const i of [0, 2])
    assert.equal(await run(row(i) + '.querySelector("button").ariaPressed'), 'true');
  await run(row(1) + '.querySelector(\'button[aria-label="Remove"]\').focus()');
  await key(send, ' ', 'Space', 32);
  await wait(
    row(1) + '===null && ' + row(2) + '.contains(document.activeElement)',
    'Keyboard removal lost focus'
  );
  // Restore ordinary ten-row paging to exercise the sentinel as a sibling.
  web.send('history:changed', { totalCount: entries.length, visibilityChanged: true });
  await wait(row(9) + '!==null && ' + row(10) + '===null', 'First page did not reload');
  await run(row(9) + '.querySelector(\'button[aria-label="Remove"]\').focus({preventScroll:true})');
  await key(send, ' ', 'Space', 32);
  await wait(
    row(9) + '===null && ' + row(8) + '.contains(document.activeElement)',
    'Lost focus at the sentinel'
  );
  entries.splice(1);
  web.send('history:changed', { totalCount: 1 });
  await wait(row(0) + '===null', 'Last page did not reload');
  await run(list + '.querySelector(\'button[aria-label="Remove"]\').focus()');
  await key(send, ' ', 'Space', 32);
  await wait(
    'document.activeElement.matches(\'[role="tab"][aria-label="History"]\')',
    'Lost focus after emptying history'
  );
}

async function exerciseSearchSelection({ ipcMain, load, run, send, wait }) {
  for (const channel of ['search:get-settings', 'search:local', 'search:online'])
    ipcMain.removeHandler(channel);
  const recent = { provider: 'youtube', query: 'Lunar sample' };
  ipcMain.handle('search:get-settings', () =>
    ok({ provider: recent.provider, recent: [recent], includeQueue: true, includeHistory: true })
  );
  const empty = { items: [], hasMore: false };
  ipcMain.handle('search:local', () =>
    ok({ queue: empty, history: empty, queued: [], downloaded: [] })
  );
  ipcMain.handle('search:online', (_, { offset }) =>
    ok({
      items: [
        { id: String(offset), title: 'Result ' + offset, url: 'https://example.invalid/' + offset }
      ],
      hasMore: offset === 0
    })
  );
  await load('en_US');
  await run(box + '.focus();' + box + '.click()');
  const selected = 'document.getElementById(' + box + '.getAttribute("aria-activedescendant"))';
  const cleared =
    'document.activeElement===' + box + ' && !' + box + '.hasAttribute("aria-activedescendant")';
  await wait('!!document.querySelector("[role=option]")', 'Recent query missing');
  await key(send, 'ArrowDown', 'ArrowDown', 40);
  await wait(selected + '?.textContent.includes("Lunar sample")', 'Recent selection missing');
  await key(send, 'Enter', 'Enter', 13);
  await wait('document.body.innerText.includes("Result 0")', 'First search page missing');
  assert.ok(await run(cleared), 'Combobox still points to a removed recent search');
  await key(send, 'ArrowUp', 'ArrowUp', 38);
  await wait(selected + '?.id.endsWith("-more-online")', 'More option missing');
  await key(send, 'Enter', 'Enter', 13);
  await wait(
    'document.querySelectorAll("[role=option]").length===2 && !document.querySelector("[id$=more-online]")',
    'Last search page missing'
  );
  assert.ok(await run(cleared), 'Combobox still points to a removed More option');
  await key(send, 'ArrowDown', 'ArrowDown', 40);
  await wait(selected + '?.textContent.includes("Result 0")', 'Result navigation lost');
}

async function exercisePlaylist({ ipcMain, settings, items, snapshot, load, run, wait, send }) {
  const url = 'https://example.invalid/collection';
  const entries = [
    { id: 'existing', title: 'Queued track', url: items[9].metadata.url },
    { id: 'new', title: 'New track', url: url + '/new' },
    { id: 'unavailable', title: 'Private track', url: '', unavailable: true }
  ];
  const fetches = [];
  const requests = [];
  settings.duplicateQueueItems = 'ask';
  ipcMain.removeHandler('video:fetch-metadata');
  ipcMain.handle('video:fetch-metadata', (_, request) => {
    fetches.push(request);
    const metadata = { ...items[9].metadata, url: request.url, requestId: request.requestId };
    return {
      result: ok(
        request.url === url
          ? { ...metadata, title: 'Collection', playlist: { entries } }
          : { ...metadata, title: 'Track details' }
      )
    };
  });
  ipcMain.handle('queue:add-playlist', (_, request) => {
    requests.push(request);
    const added = {
      ...items[9],
      id: 'playlist-track',
      playlistRequestId: request.metadata.requestId,
      metadata: {
        ...items[9].metadata,
        requestId: 'playlist-track',
        playlistEntry: true,
        title: entries[1].title,
        url: entries[1].url
      }
    };
    return ok({ snapshot: { ...snapshot, items: [added, ...items] }, added: 1, skipped: 2 });
  });
  await load('en_US');
  await run(box + '.focus();' + box + '.select()');
  await send('Input.insertText', { text: url });
  const track = (label) =>
    `document.querySelector('#media-overview button[aria-label="${label}"]')`;
  await wait(track('Private track') + '?.disabled', 'Unavailable playlist entry was selectable');
  await run(track('New track') + '.click()');
  await wait('!!' + track('Back to playlist'), 'Missing playlist track preview');
  assert.deepEqual(
    fetches.map((request) => request.url),
    [url, entries[1].url]
  );
  assert.equal(fetches[1].allowPlaylist, false);
  await run(track('Back to playlist') + '.click()');
  const button = (selector, label) =>
    `Array.from(document.querySelectorAll('${selector} button')).find(b=>b.textContent==="${label}")`;
  const add = button('#media-overview', 'Add all to queue');
  const dialog = 'document.querySelector("[role=dialog]")';
  for (const choice of ['Cancel', 'Skip duplicates']) {
    await run(add + '.click()');
    await wait(
      dialog + '?.innerText.includes("1 item is already queued")',
      'Duplicate warning missing'
    );
    assert.ok(await run(dialog + '.innerText.includes("1 item is unavailable")'));
    assert.equal(requests.length, 0);
    await run(button('[role=dialog]', choice) + '.click()');
    await wait('!' + dialog, 'Playlist review did not close');
  }
  await wait('document.body.innerText.includes("Added 1 · Skipped 2")', 'Missing playlist result');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].metadata.requestId, fetches[0].requestId);
  assert.deepEqual(requests[0].indices, [0, 1, 2]);
  assert.equal(requests[0].includeDuplicates, false);
  await run(track('Close') + '.click()');
  await wait('!!document.querySelector("[data-queue-id=playlist-track]")', 'Added track missing');
  console.log('Playlist track, cancellation, duplicate review and queue refresh passed');
}

export async function exerciseMedia(ctx) {
  const { items, ipcMain, settings, snapshot } = ctx;
  await exerciseEdits(ctx);
  const opened = [],
    removed = [];
  const song = items.find((i) => i.id === 'q2');
  song.metadata = { ...song.metadata, title: 'Song' };
  song.exportSettings = {
    ...song.exportSettings,
    outputFormat: 'mp3',
    trimEndSeconds: song.metadata.duration,
    savePath: join(settings.defaultDownloadLocation, 'exports', 'Song.mp3')
  };
  const entries = Array.from(
    { length: process.env.COSMO_HISTORY_PROFILE === '1' ? 5000 : 100 },
    (_, i) => ({
      ...song,
      id: 'h' + i,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      settings: { ...settings, createFolderPerDownload: true },
      status: i === 0 ? 'failed' : 'completed',
      metadata: {
        ...song.metadata,
        requestId: 'h' + i,
        title: i ? 'History ' + i : 'Song',
        thumbnail:
          i % 2 === 0
            ? 'https://example.invalid/thumb.png'
            : 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII='
      },
      outputPath: i
        ? join(settings.defaultDownloadLocation, 'Finished', 'Item' + i + '.mp3')
        : undefined
    })
  );
  ipcMain.removeHandler('history:get');
  ipcMain.handle('history:get', (_, { offset, limit, includeEntryId }) => {
    const page = entries.slice(offset, offset + limit);
    const selected = entries.find((e) => e.id === includeEntryId);
    return ok({
      entries: page,
      totalCount: entries.length,
      storedCount: entries.length,
      selectedEntry: selected && !page.includes(selected) ? selected : undefined
    });
  });
  ipcMain.handle('history:update-export-settings', (_, { entryId, exportSettings }) => {
    const entry = entries.find((e) => e.id === entryId);
    entry.exportSettings = exportSettings;
    return ok(entry);
  });
  ipcMain.handle('history:get-file-size', () => ok(64));
  ipcMain.handle('history:open-media', (_, req) => {
    opened.push(req.entryId);
    return ok(null);
  });
  ipcMain.handle('history:remove', (_, req) => {
    entries.splice(
      entries.findIndex((e) => e.id === req.entryId),
      1
    );
    return ok(null);
  });
  ipcMain.handle('queue:remove', (_, req) => {
    removed.push(req.itemId);
    items.splice(
      items.findIndex((i) => i.id === req.itemId),
      1
    );
    return ok(snapshot);
  });
  await exerciseDestinations({ ...ctx, removed });
  await exerciseFocus({ ...ctx, opened });
  await exerciseHistory({ ...ctx, entries });
  await exerciseSearchSelection(ctx);
  await exercisePlaylist(ctx);
  console.log('Saved export, history viewport and keyboard checks passed');
}
