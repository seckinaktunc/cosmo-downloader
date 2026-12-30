import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expireLogs } from '@main/services/logRetention';
import { createLogWriter, getCommittedLogSize } from '@main/services/logWriter';

const day = 86_400_000;
const now = Date.UTC(2026, 11, 30, 12);
let root: string;
let logs: string;

function logFile(folder: string, name: string, daysOld: number): string {
  const path = join(folder, name);
  writeFileSync(path, '');
  const date = new Date(now - daysOld * day);
  utimesSync(path, date, date);
  return path;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cosmo-retention-test-'));
  logs = join(root, 'logs');
  mkdirSync(logs);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('log retention', () => {
  it('removes only regular .log files strictly older than the cutoff', async () => {
    const old = logFile(logs, 'stale.log', 8);
    const boundary = logFile(logs, 'boundary.log', 7);
    const recent = logFile(logs, 'new.log', 2);
    const unrelated = logFile(logs, 'unrelated.log.txt', 40);
    const nested = join(logs, 'folder.log');
    mkdirSync(nested);
    const inside = logFile(nested, 'nested.log', 40);
    await expireLogs(logs, 7, now);
    expect(existsSync(old)).toBe(false);
    for (const path of [boundary, recent, unrelated, nested, inside])
      expect(existsSync(path)).toBe(true);
  });

  it('keeps all logs when automatic expiry is disabled or invalid', async () => {
    const path = logFile(logs, 'keep.log', 300);
    for (const days of [0, -1, Number.NaN, Number.NEGATIVE_INFINITY]) {
      await expireLogs(logs, days, now);
      expect(existsSync(path)).toBe(true);
    }
  });

  it('allows cleanup before the first log has been written', async () => {
    const absent = join(root, 'no-logs');
    await expect(expireLogs(absent, 7, now)).resolves.toBeUndefined();
    expect(existsSync(absent)).toBe(false);
  });

  it('preserves even an empty active log and expires it once the writer closes', async () => {
    const path = logFile(logs, 'active.log', 30);
    const writer = createLogWriter(path, vi.fn());
    try {
      expect(getCommittedLogSize(path)).toBe(0);
      await expireLogs(logs, 1, now);
      expect(existsSync(path)).toBe(true);
      await expireLogs(relative(process.cwd(), logs), 1, now);
      expect(existsSync(path)).toBe(true);
    } finally {
      await writer.close();
    }
    expect(getCommittedLogSize(path)).toBeUndefined();
    const stale = new Date(now - 30 * day);
    utimesSync(path, stale, stale);
    await expireLogs(logs, 1, now);
    expect(existsSync(path)).toBe(false);
  });

  it('does not follow a linked log directory or traverse a nested directory link', async () => {
    const other = join(root, 'other');
    mkdirSync(other);
    const outside = logFile(other, 'keep.log', 30);
    const alias = join(logs, 'linked.log');
    symlinkSync(other, alias, process.platform === 'win32' ? 'junction' : 'dir');
    await expireLogs(logs, 1, now);
    expect(lstatSync(alias).isSymbolicLink()).toBe(true);
    expect(existsSync(outside)).toBe(true);
    await expireLogs(alias, 1, now);
    expect(existsSync(outside)).toBe(true);
  });

  it('leaves symbolic links to old files intact where file links are supported', async ({
    skip
  }) => {
    const outside = logFile(root, 'linked-target.log', 30);
    const alias = join(logs, 'alias.log');
    try {
      symlinkSync(outside, alias, 'file');
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        skip('Creating Windows file symlinks is unavailable in this session.');
        return;
      }
      throw error;
    }
    await expireLogs(logs, 1, now);
    expect(lstatSync(alias).isSymbolicLink()).toBe(true);
    expect(existsSync(outside)).toBe(true);
  });
});
