import { app } from 'electron';
import { chmodSync, existsSync } from 'fs';
import { join } from 'path';

export type BinaryPaths = {
  ytdlp: string;
  deno: string;
  ffmpeg: string;
  ffprobe?: string;
};

export class BinaryMissingError extends Error {
  constructor(binaryName: string, expectedPath: string) {
    super(`${binaryName} was not found at ${expectedPath}. Run npm run download:binaries.`);
    this.name = 'BinaryMissingError';
  }
}

function getPlatformDirectory(): string {
  return `${process.platform}-${process.arch}`;
}

function getResourcesRoot(): string {
  if (app.isPackaged) {
    return process.resourcesPath;
  }

  return process.env.COSMO_DEV_RESOURCES ?? join(app.getAppPath(), 'resources');
}

function executableName(baseName: string): string {
  return process.platform === 'win32' ? `${baseName}.exe` : baseName;
}

function ensureExecutable(filePath: string): void {
  if (process.platform !== 'win32' && existsSync(filePath)) {
    chmodSync(filePath, 0o755);
  }
}

export class BinaryService {
  private resolveEngine?: () => string | undefined;

  setDownloaderResolver(resolveEngine: () => string | undefined): void {
    this.resolveEngine = resolveEngine;
  }

  getPaths(): BinaryPaths {
    const directory = join(getResourcesRoot(), 'bin', getPlatformDirectory());
    const updatedEngine = this.resolveEngine?.();
    const ytdlp = updatedEngine ?? join(directory, executableName('yt-dlp'));
    const deno = join(directory, executableName('deno'));
    const ffmpeg = join(directory, executableName('ffmpeg'));
    const ffprobe = join(directory, executableName('ffprobe'));

    this.assertBinary('yt-dlp', ytdlp);
    this.assertBinary('deno', deno);
    this.assertBinary('ffmpeg', ffmpeg);
    if (!updatedEngine) ensureExecutable(ytdlp);
    ensureExecutable(deno);
    ensureExecutable(ffmpeg);

    if (existsSync(ffprobe)) {
      ensureExecutable(ffprobe);
      return { ytdlp, deno, ffmpeg, ffprobe };
    }

    return { ytdlp, deno, ffmpeg };
  }

  private assertBinary(name: string, filePath: string): void {
    if (!existsSync(filePath)) {
      throw new BinaryMissingError(name, filePath);
    }
  }
}
