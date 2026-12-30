import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, readFileSync } from 'fs';
import { mkdir, open, rename, rm } from 'fs/promises';
import { dirname } from 'path';

const DEFAULT_WRITE_DELAY_MS = 150;

export type LoadJsonFileStateOptions<T> = {
  createFallback: () => T;
  deserialize: (value: unknown) => T;
  now?: () => Date;
  preserveOriginal?: (parsed: T) => boolean;
};

export type LoadJsonFileStateResult<T> = {
  value: T;
  backupPath?: string;
  needsRewrite: boolean;
  wasMissing: boolean;
};

export type BufferedJsonFileOptions<T> = {
  getValue: () => T;
  delayMs?: number;
  serialize?: (value: T) => string;
};

export function toPrettyJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function createCorruptBackupPath(filePath: string, at: Date): string {
  return `${filePath}.corrupt-${at.toISOString().replace(/[:.]/g, '-')}`;
}

// An unreadable profile must not be overwritten with fallback data later
// in this session. Only a successful reload can re-enable writes.
const unreadable = new Set<string>();

export function loadJsonFileState<T>(
  filePath: string,
  options: LoadJsonFileStateOptions<T>
): LoadJsonFileStateResult<T> {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
    unreadable.delete(filePath);
  } catch (error) {
    const wasMissing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    if (!wasMissing) {
      unreadable.add(filePath);
      console.warn('Profile read failed. Saving this file is disabled until reload.');
    } else unreadable.delete(filePath);
    return { value: options.createFallback(), needsRewrite: false, wasMissing };
  }
  let value: T;
  try {
    value = options.deserialize(JSON.parse(raw));
    if (!options.preserveOriginal?.(value)) {
      return { value, needsRewrite: false, wasMissing: false };
    }
  } catch {
    value = options.createFallback();
  }

  // Preserve original bytes for invalid JSON and partially readable collections.
  // Keep the valid rows available even if a read-only drive blocks the backup.
  const backupPath = createCorruptBackupPath(filePath, options.now?.() ?? new Date());
  try {
    copyFileSync(filePath, backupPath, constants.COPYFILE_EXCL);
  } catch {
    unreadable.add(filePath);
    console.warn('Profile backup failed. The original file will be preserved.');
    return { value, needsRewrite: false, wasMissing: false };
  }
  return { value, backupPath, needsRewrite: true, wasMissing: false };
}

export async function replaceFile(filePath: string, content: string): Promise<void> {
  if (unreadable.has(filePath)) throw new Error('Cannot replace an unreadable profile file.');
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = filePath + '.' + randomUUID() + '.tmp';
  // Only the writer that successfully created this sibling can remove it.
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, filePath);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export class BufferedJsonFile<T> {
  private timer: NodeJS.Timeout | null = null;
  private dirty = false;
  private flushing = false;
  private flushPromise: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath: string,
    private readonly options: BufferedJsonFileOptions<T>
  ) {}

  scheduleWrite(): void {
    this.dirty = true;

    if ((this.options.delayMs ?? DEFAULT_WRITE_DELAY_MS) <= 0) {
      this.flushInBackground();
      return;
    }

    if (this.timer) {
      clearTimeout(this.timer);
    }

    if (this.flushing) {
      return;
    }

    this.timer = setTimeout(() => {
      this.timer = null;
      this.flushInBackground();
    }, this.options.delayMs ?? DEFAULT_WRITE_DELAY_MS);
  }

  flushInBackground(): void {
    void this.flushNow().catch(() =>
      console.warn(
        'Profile write failed. Pending data will be retried on the next save or shutdown.'
      )
    );
  }

  async flushNow(): Promise<void> {
    this.dirty = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    return this.startFlushLoop();
  }

  async flushPendingOnDispose(): Promise<void> {
    // A save in progress can fail after newer edits have been accepted.
    // Join that attempt first, then give dirty data one final write below.
    if (this.flushing) await this.flushPromise.catch(() => undefined);
    if (!this.dirty && !this.flushing && this.timer == null) {
      return;
    }

    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.startFlushLoop();
  }

  private startFlushLoop(): Promise<void> {
    if (this.flushing) {
      return this.flushPromise;
    }

    this.flushing = true;
    this.flushPromise = this.writePending();
    return this.flushPromise;
  }

  private async writePending(): Promise<void> {
    try {
      while (this.dirty) {
        this.dirty = false;
        const content = (this.options.serialize ?? toPrettyJson)(this.options.getValue());
        await replaceFile(this.filePath, content);
      }
    } catch (error) {
      this.dirty = true;
      throw error;
    } finally {
      this.flushing = false;
    }
  }
}
