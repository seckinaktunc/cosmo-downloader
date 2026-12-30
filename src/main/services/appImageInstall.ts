import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  unlinkSync
} from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { app } from 'electron';
import { AppImageUpdater } from 'electron-updater';

class InvalidAppImageCache extends Error {}

function stagedDigest(path: string): string {
  const hash = createHash('sha512');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const file = openSync(path, 'r');
  try {
    let bytes: number;
    while ((bytes = readSync(file, buffer, 0, buffer.length, null)) > 0)
      hash.update(buffer.subarray(0, bytes));
    return hash.digest('base64');
  } finally {
    closeSync(file);
  }
}

// The updater calls this synchronously from both quitAndInstall and the final quit event.
// Never remove a working AppImage to make space for an unverified or missing update.
export function replaceAppImage(current: string, installer: string, sha512: string): string {
  if (!isAbsolute(current) || !isAbsolute(installer) || current === installer || !sha512)
    throw new Error('Invalid AppImage update inputs.');
  const source = lstatSync(installer);
  if (!source.isFile() || !lstatSync(current).isFile())
    throw new Error('Expected regular AppImage files.');
  if (!source.size) throw new InvalidAppImageCache('Cached AppImage is empty.');

  // Match electron-updater's handling of stable, user-chosen and versioned names.
  const directory = dirname(current);
  const destination = /\d+\.\d+\.\d+/.test(basename(current))
    ? join(directory, basename(installer))
    : current;
  const staging = mkdtempSync(join(directory, '.cosmo-update-'));
  const staged = join(staging, 'update.AppImage');
  try {
    copyFileSync(installer, staged, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    if (stagedDigest(staged) !== sha512)
      throw new InvalidAppImageCache('AppImage update checksum mismatch.');
    chmodSync(staged, 0o755);
    if (destination === current) {
      renameSync(staged, current);
    } else {
      // Claim the new version without overwriting a different installation.
      try {
        linkSync(staged, destination);
      } catch (error) {
        if (
          !['ENOSYS', 'EOPNOTSUPP', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')
        )
          throw error;
        copyFileSync(staged, destination, constants.COPYFILE_EXCL);
        try {
          if (stagedDigest(destination) !== sha512)
            throw new Error('AppImage copy checksum mismatch.');
          chmodSync(destination, 0o755);
        } catch (error) {
          unlinkSync(destination);
          throw error;
        }
      }
      try {
        unlinkSync(current);
      } catch {
        // The update is complete, but preserve the original name if it cannot be retired.
        console.warn('Unable to remove the previous AppImage.');
      }
    }
  } finally {
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      console.warn('Unable to clean AppImage staging directory.');
    }
  }
  // The library normally moves its cached installer. Release only the same cache file.
  try {
    const cached = lstatSync(installer, { throwIfNoEntry: false });
    if (cached?.dev === source.dev && cached.ino === source.ino) unlinkSync(installer);
  } catch {
    console.warn('Unable to clean the cached AppImage.');
  }
  return destination;
}

// Remove this workaround once the pinned electron-updater stages replacements safely.
// Keep the library's feed selection, download cache, quit handlers and event dispatch.
export function createLinuxUpdater(): AppImageUpdater {
  class CosmoAppImageUpdater extends AppImageUpdater {
    protected override doInstall({ isForceRunAfter }: { isForceRunAfter: boolean }): boolean {
      const image = process.env.APPIMAGE;
      const installer = this.installerPath;
      const digest = this.downloadedUpdateHelper?.downloadedFileInfo?.sha512;
      if (!image || !installer || !digest) throw new Error('Missing AppImage update information.');
      let destination: string;
      try {
        destination = replaceAppImage(image, installer, digest);
      } catch (error) {
        // The same-session cache checks existence only. Recreate the helper on retry
        // so electron-updater verifies the disk copy before deciding to reuse it.
        if (error instanceof InvalidAppImageCache) this.downloadedUpdateHelper = null;
        throw error;
      }
      if (destination !== image) this.emit('appimage-filename-updated', destination);
      if (isForceRunAfter) {
        // BaseUpdater requests quit on the next turn. Wait until the old process has
        // flushed state and released Cosmo's single-instance lock before relaunching.
        app.relaunch({ execPath: destination, args: [] });
      } else {
        execFileSync(destination, [], {
          env: {
            ...process.env,
            APPIMAGE_SILENT_INSTALL: 'true',
            APPIMAGE_EXIT_AFTER_INSTALL: 'true'
          }
        });
      }
      return true;
    }
  }
  return new CosmoAppImageUpdater();
}
