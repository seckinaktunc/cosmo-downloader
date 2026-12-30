import { app } from 'electron';
import { accessSync, constants, existsSync } from 'fs';
import { join } from 'path';

export type BinaryPaths = {
  ytdlp: string;
  deno: string;
  ffmpeg: string;
  ffprobe?: string;
};

export class BinaryMissingError extends Error {
  constructor(binaryName: string, expectedPath: string, reason = 'was not found') {
    super(
      `${binaryName} ${reason} at ${expectedPath}. ${app.isPackaged ? 'Reinstall the application.' : 'Run npm run download:binaries.'}`
    );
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

    if (existsSync(ffprobe)) {
      this.assertBinary('ffprobe', ffprobe);
      return { ytdlp, deno, ffmpeg, ffprobe };
    }

    return { ytdlp, deno, ffmpeg };
  }

  private assertBinary(name: string, filePath: string): void {
    // Modes are set when packaging or installing an engine update. AppImages
    // and shared installations may be executable but read-only to this user.
    try {
      accessSync(filePath, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      throw new BinaryMissingError(name, filePath, missing ? undefined : 'is not executable');
    }
  }
}
