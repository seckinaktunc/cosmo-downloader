import type { App, BrowserWindow, WebContents } from 'electron';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { BinaryService } from './services/binaryService';

// The Linux package check cold-starts four tools from a compressed AppImage.
const linuxSmoke = process.platform === 'linux';

type SmokeWindow = Pick<BrowserWindow, 'on'> & {
  webContents: Pick<WebContents, 'on' | 'once' | 'executeJavaScript' | 'ipc'>;
};

export function prepareSmokeProfile(app: App): void {
  const profile = process.env.COSMO_SMOKE_PROFILE;
  if (
    !profile ||
    !isAbsolute(profile) ||
    !/^cosmo-smoke-[a-z0-9]+$/i.test(basename(profile)) ||
    resolve(app.commandLine.getSwitchValue('user-data-dir')) !== resolve(profile)
  ) {
    throw new Error('The smoke test requires its own disposable profile.');
  }
  if (app.commandLine.hasSwitch('no-sandbox'))
    throw new Error('Smoke test cannot run without the Chromium sandbox.');
  for (const key of ['userData', 'sessionData', 'downloads', 'temp'] as const)
    app.setPath(key, profile);
}

async function verifyTools(): Promise<void> {
  const { ytdlp, ffmpeg, ffprobe, deno } = new BinaryService().getPaths();
  if (!ffprobe) throw new Error('Bundled FFprobe is missing.');
  const tools = [
    [ytdlp, ['--ignore-config', '--version'], /^\d+\.\d+\.\d+/],
    [ffmpeg, ['-version'], /^ffmpeg version /],
    [ffprobe, ['-version'], /^ffprobe version /],
    [deno, ['--version'], /^deno \d+/]
  ] as const;
  for (const [path, args, signature] of tools) {
    const { stdout } = await promisify(execFile)(path, [...args], {
      windowsHide: true,
      timeout: linuxSmoke ? 30_000 : 10_000,
      maxBuffer: 128 * 1024
    });
    if (!signature.test(stdout)) throw new Error('Unexpected binary version response.');
    console.log('[smoke-test]', stdout.split(/\r?\n/)[0].slice(0, 120));
  }
  // Exercise the actual executables on the mounted filesystem. Keep every write
  // inside the disposable profile created and removed by the smoke runner.
  const cwd = await mkdtemp(join(process.env.COSMO_SMOKE_PROFILE!, 'media-'));
  const run = (binary: string, args: string[]): Promise<string> =>
    promisify(execFile)(binary, args, {
      cwd,
      windowsHide: true,
      timeout: linuxSmoke ? 30_000 : 15_000,
      maxBuffer: 128 * 1024
    }).then(({ stdout }) => stdout);
  await run(ffmpeg, [
    '-nostdin',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=8000:cl=mono',
    '-t',
    '1',
    'fixture.wav'
  ]);
  const wav = await readFile(join(cwd, 'fixture.wav'));
  const server = createServer((request, response) => {
    if (request.url !== '/fixture.wav') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length });
    response.end(wav);
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Loopback listener failed.');
    const title = await run(ytdlp, [
      '--ignore-config',
      '--no-cache-dir',
      '--proxy',
      '',
      '--no-playlist',
      '--no-simulate',
      '--print',
      'before_dl:%(title)s',
      '-o',
      'received.wav',
      `http://127.0.0.1:${address.port}/fixture.wav`
    ]);
    const codec = await run(ffprobe, [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_name',
      '-of',
      'csv=p=0',
      'received.wav'
    ]);
    if (
      !title.trim() ||
      codec.trim() !== 'pcm_s16le' ||
      !(await readFile(join(cwd, 'received.wav'))).equals(wav)
    )
      throw Error('Bundled media round trip failed.');
    console.log('[smoke-test] Loopback metadata, audio bytes and codec verified.');
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

async function verifyApplication(window: SmokeWindow): Promise<void> {
  const run = (script: string): Promise<boolean> => window.webContents.executeJavaScript(script);
  const waitUntil = async (script: string): Promise<void> => {
    for (let count = 0; count < 100; count++) {
      if (await run(script)) return;
      await delay(100);
    }
    throw new Error('Renderer did not reach expected interactive state.');
  };
  await waitUntil(`document.querySelector('[data-slot="app-bottom-bar"]') !== null &&
    document.querySelectorAll('header button[aria-pressed][aria-label]:enabled').length >= 2 &&
    document.querySelectorAll('main [role="tablist"] [role="tab"]').length >= 5`);
  const bridge = await run(`(async()=>{
    if(!document.documentElement.lang || typeof require !== 'undefined' || typeof process !== 'undefined')return false;
    const [settings,queue]=await Promise.all([window.cosmo.settings.get(),window.cosmo.queue.get()]);
    if(!settings.ok || settings.data.automaticUpdates || settings.data.clipboardPrefetchEnabled || settings.data.autoPasteLinks || !queue.ok || queue.data.items.length)return false;
    const active=document.querySelector('[role="tablist"] [role="tab"][aria-selected="true"]');
    active.focus();
    active.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    return true;
  })()`);
  if (!bridge) throw new Error('Unexpected renderer isolation or preload response.');
  // A hidden BrowserWindow has no OS focus. Check roving focus, then activate
  // the focused tab explicitly as a keyboard user would in manual mode.
  await waitUntil(
    `document.activeElement === document.querySelectorAll('[role="tablist"] [role="tab"]')[1]`
  );
  await run(
    `document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`
  );
  await waitUntil(`document.activeElement.matches('[role="tab"][aria-selected="true"]') &&
    document.activeElement === document.querySelectorAll('[role="tablist"] [role="tab"]')[1]`);
  await verifyTools();
  await writeFile(
    join(process.env.COSMO_SMOKE_PROFILE!, 'verified.json'),
    JSON.stringify({ ok: true }),
    { flag: 'wx' }
  );
}

export function attachSmokeTestHandlers(
  app: Pick<App, 'exit'>,
  mainWindow: SmokeWindow,
  verify = verifyApplication
): void {
  let settled = false;
  let sandboxed = false;
  const finish = (code: number, reason?: string): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    if (reason) console.error('[smoke-test]', reason);
    app.exit(code);
  };
  const timeout = setTimeout(
    () => finish(1, 'Application readiness timed out.'),
    linuxSmoke ? 150_000 : 50_000
  );
  mainWindow.webContents.ipc.once('cosmo:smoke-sandbox', (_event, sandbox, isolated) => {
    sandboxed = sandbox === true && isolated === true;
  });
  mainWindow.webContents.on('did-fail-load', (_, code, reason) =>
    finish(1, `renderer failed to load (${code}): ${reason}`)
  );
  mainWindow.webContents.on('render-process-gone', (_, details) =>
    finish(1, `renderer process exited: ${details.reason}`)
  );
  mainWindow.on('unresponsive', () => finish(1, 'main window became unresponsive'));
  mainWindow.webContents.once('did-finish-load', () => {
    if (settled) return;
    if (!sandboxed) {
      finish(1, 'Missing sandbox or context isolation proof.');
      return;
    }
    void verify(mainWindow).then(
      () => finish(0),
      (error) => finish(1, error instanceof Error ? error.message : String(error))
    );
  });
}
