import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { APP_ID, APP_NAME } from '../appIdentity';

function launchCommand(): string[] {
  if (app.isPackaged) {
    const image = process.platform === 'linux' && process.env.APPIMAGE;
    return [image && isAbsolute(image) ? image : process.execPath];
  }

  // Keep the existing development login item name and path across upgrades.
  const node = process.env.COSMO_DEV_NODE ?? process.env.npm_node_execpath;
  if (!node || !isAbsolute(node)) {
    throw new Error('Start Cosmo with npm run dev before enabling launch at startup.');
  }
  return [node, resolve(app.getAppPath(), 'scripts', 'dev-v2.mjs')];
}

function desktopArgument(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error('Invalid startup path.');
  // Desktop Entry values are unescaped once before the Exec argument parser reads them.
  const escaped = value
    .replace(/["`$\\]/g, '\\$&')
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '%%');
  return `"${escaped}"`;
}

function devLoginItem(id: string, command: string[]): string {
  const args = command.map((part) => {
    const escaped = part.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return `<string>${escaped}</string>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Label</key><string>${id}</string>
  <key>ProgramArguments</key><array>${args.join('')}</array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;
}

function desktopEntry(name: string, command: string[]): string {
  return `[Desktop Entry]\nType=Application\nName=${name}\nExec=${command.map(desktopArgument).join(' ')}\nTerminal=false\n`;
}

async function saveEntry(file: string, contents: string, previous?: string): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
    if (previous !== undefined && (await readDesktopEntry(file)) !== previous) return;
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readDesktopEntry(file: string): Promise<string | undefined> {
  const info = await lstat(file);
  if (!info.isFile() || info.size > 32 * 1024) return;
  return readFile(file, 'utf8');
}

function linuxStartupFile(): string {
  return join(app.getPath('appData'), 'autostart', APP_ID + '.desktop');
}

// On ordinary quit electron-updater replaces the AppImage without relaunching.
// Electron can exit as soon as the event returns, so this small repair must finish inline.
export function reconcileAppImageRename(destination: string): void {
  const image = process.env.APPIMAGE;
  if (!image?.startsWith('/') || posix.dirname(destination) !== posix.dirname(image)) return;
  try {
    if (
      lstatSync(image, { throwIfNoEntry: false }) ||
      !lstatSync(destination, { throwIfNoEntry: false })?.isFile()
    )
      return;
    const file = linuxStartupFile();
    const expected = desktopEntry(APP_NAME, [image]);
    const stillOwned = (): boolean => {
      const info = lstatSync(file, { throwIfNoEntry: false });
      return (
        !!info?.isFile() &&
        info.size === Buffer.byteLength(expected) &&
        readFileSync(file, 'utf8') === expected
      );
    };
    if (!stillOwned()) return;
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, desktopEntry(APP_NAME, [destination]), { flag: 'wx', mode: 0o600 });
      if (stillOwned()) renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
  } catch {
    // The new application will retry on its first launch. Never abort installation.
    console.warn('Unable to reconcile Linux launch at startup after update.');
  }
}

async function repairDesktopEntry(image: string): Promise<void> {
  const file = linuxStartupFile();
  const current = await readDesktopEntry(file);
  const encoded = current?.match(/^Exec="(\/.+)"$/m)?.[1];
  if (!encoded) return;
  // Only accept a single argument that exactly round-trips through our writer.
  // Extra keys (including Hidden=true), flags and custom commands stay untouched.
  const oldImage = encoded
    .replaceAll('%%', '%')
    .replaceAll('\\\\', '\\')
    .replace(/\\(["`$\\])/g, '$1');
  if (image === oldImage || desktopEntry(APP_NAME, [oldImage]) !== current) return;
  try {
    await lstat(oldImage);
    return; // Another installed copy still owns this entry.
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  await saveEntry(file, desktopEntry(APP_NAME, [image]), current);
}

let startupRepair: Promise<void> | undefined;

export async function reconcileLinuxStartup(enabled: boolean): Promise<void> {
  const image = process.env.APPIMAGE;
  if (
    !enabled ||
    process.platform !== 'linux' ||
    !app.isPackaged ||
    !image ||
    !image.startsWith('/')
  )
    return;
  startupRepair = repairDesktopEntry(image).catch((error: NodeJS.ErrnoException) => {
    // Missing entries can mean a user disabled launch from the desktop settings.
    if (error.code !== 'ENOENT') console.warn('Unable to reconcile Linux launch at startup.');
  });
  return startupRepair;
}

export async function setLaunchAtStartup(enabled: boolean): Promise<void> {
  if (startupRepair) await startupRepair;
  const name = app.isPackaged ? APP_NAME : `${APP_NAME} V2 Dev`;
  if (process.platform === 'win32') {
    const [path, ...args] = enabled ? launchCommand() : [];
    // Electron quotes each Windows argument. Use a distinct login item for the dev profile.
    app.setLoginItemSettings({ name, openAtLogin: enabled, path, args });
    return;
  }
  if (process.platform === 'darwin' && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: enabled });
    return;
  }
  if (process.platform !== 'linux' && process.platform !== 'darwin') {
    throw new Error('Launch at startup is unavailable on this platform.');
  }

  const id = app.isPackaged ? APP_ID : `${APP_ID}.v2-dev`;
  const mac = process.platform === 'darwin';
  const file = mac
    ? join(app.getPath('home'), 'Library', 'LaunchAgents', `${id}.plist`)
    : join(app.getPath('appData'), 'autostart', `${id}.desktop`);
  if (!enabled) {
    await rm(file, { force: true });
    return;
  }

  const command = launchCommand();
  const contents = mac ? devLoginItem(id, command) : desktopEntry(name, command);
  await mkdir(dirname(file), { recursive: true });
  await saveEntry(file, contents);
}
