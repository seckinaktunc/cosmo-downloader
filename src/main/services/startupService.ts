import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { APP_ID, APP_NAME } from '../appIdentity';

function launchCommand(): string[] {
  if (app.isPackaged) {
    const image = process.platform === 'linux' && process.env.APPIMAGE;
    return [image && isAbsolute(image) ? image : process.execPath];
  }

  // The development app directory is out-v2. Recreate its Vite environment at login.
  const node = process.env.COSMO_DEV_NODE ?? process.env.npm_node_execpath;
  if (!node || !isAbsolute(node)) {
    throw new Error('Start Cosmo with npm run dev:v2 before enabling launch at startup.');
  }
  return [node, resolve(app.getAppPath(), '..', 'scripts', 'dev-v2.mjs')];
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

export async function setLaunchAtStartup(enabled: boolean): Promise<void> {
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
  const contents = mac
    ? devLoginItem(id, command)
    : `[Desktop Entry]\nType=Application\nName=${name}\nExec=${command.map(desktopArgument).join(' ')}\nTerminal=false\n`;
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}
