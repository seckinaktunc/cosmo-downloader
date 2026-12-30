import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  renameSync,
  readdirSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'fs';
import { open, rename } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferedJsonFile, loadJsonFileState } from '@main/utils/jsonFileState';
import { drainAndFlush } from '@main/services/shutdown';

vi.mock('fs/promises', { spy: true });
vi.mock('node:crypto', { spy: true });

const tempDirs: string[] = [];

function createTempPath(filename: string): string {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-json-state-'));
  tempDirs.push(directory);
  return join(directory, filename);
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

describe('BufferedJsonFile', () => {
  it('leaves a colliding temporary file untouched when exclusive creation fails', async () => {
    const path = createTempPath('queue.json');
    const id = randomUUID();
    const existing = path + '.' + id + '.tmp';
    writeFileSync(existing, 'unrelated');
    vi.mocked(randomUUID).mockReturnValueOnce(id);
    const file = new BufferedJsonFile(path, { getValue: () => 42 });
    await expect(file.flushNow()).rejects.toMatchObject({ code: 'EEXIST' });
    expect(readFileSync(existing, 'utf8')).toBe('unrelated');
    await file.flushPendingOnDispose();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toBe(42);
  });

  it('cleans partial writes, reports failures once and retries the newest revision', async () => {
    const path = createTempPath('queue.json');
    writeFileSync(path, '[0]');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { open: realOpen } = await vi.importActual<typeof import('fs/promises')>('fs/promises');
    const writing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    vi.mocked(open).mockImplementationOnce(async (...args) => {
      const handle = await realOpen(...args);
      vi.spyOn(handle, 'writeFile').mockImplementationOnce(async () => {
        await handle.write('[');
        writing.resolve();
        await resume.promise;
        throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
      });
      return handle;
    });
    let value = 1;
    const file = new BufferedJsonFile(path, { getValue: () => [value], delayMs: 1 });
    file.scheduleWrite();
    await writing.promise;
    value = 2;
    file.scheduleWrite();
    resume.resolve();
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Profile write failed'))
    );
    expect(readdirSync(join(path, '..'))).toEqual(['queue.json']);
    expect(readFileSync(path, 'utf8')).toBe('[0]');
    vi.mocked(rename).mockRejectedValueOnce(Object.assign(Error('locked'), { code: 'EACCES' }));
    await drainAndFlush([], [() => file.flushPendingOnDispose()]);
    expect(warn).toHaveBeenLastCalledWith('A shutdown task failed.');
    expect(readFileSync(path, 'utf8')).toBe('[0]');
    expect(readdirSync(join(path, '..'))).toEqual(['queue.json']);
    await file.flushPendingOnDispose();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([2]);
  });

  it('loads the last complete revision after the writer dies just before publication', async () => {
    const path = createTempPath('state.json');
    writeFileSync(path, '[1]');
    // Kill only this fixture child after the sibling was synced and closed.
    const child = spawnSync(
      process.execPath,
      [
        '--experimental-transform-types',
        '--input-type=module',
        '-e',
        `
        import fs from 'node:fs/promises';
        import { syncBuiltinESMExports } from 'node:module';
        fs.rename = () => process.kill(process.pid, 'SIGKILL');
        syncBuiltinESMExports();
        const { BufferedJsonFile } = await import('./src/main/utils/jsonFileState.ts');
        await new BufferedJsonFile(process.argv[1], { getValue: () => [2] }).flushNow();
      `,
        path
      ],
      { timeout: 10000, windowsHide: true }
    );
    expect(child.error).toBeUndefined();
    expect(child.status).not.toBe(0);
    const orphan = readdirSync(join(path, '..')).find((name) => name.endsWith('.tmp'));
    expect(orphan, child.stderr.toString()).toBeTruthy();
    expect(JSON.parse(readFileSync(join(path, '..', orphan!), 'utf8'))).toEqual([2]);
    const restored = loadJsonFileState(path, {
      createFallback: () => [],
      deserialize: (value) => value
    });
    expect(restored.value).toEqual([1]);
    expect(restored.needsRewrite).toBe(false);
    const next = new BufferedJsonFile(path, { getValue: () => [3] });
    await next.flushNow();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([3]);
  }, 15000);

  it('coalesces rapid scheduled writes into one flush', async () => {
    const filePath = createTempPath('state.json');
    const state = { value: 1 };
    const serialize = vi.fn((value: typeof state) => `${JSON.stringify(value)}\n`);
    const persistence = new BufferedJsonFile(filePath, {
      getValue: () => state,
      delayMs: 20,
      serialize
    });

    persistence.scheduleWrite();
    state.value = 2;
    persistence.scheduleWrite();
    state.value = 3;
    persistence.scheduleWrite();

    await vi.waitFor(() => expect(existsSync(filePath)).toBe(true));
    await persistence.flushPendingOnDispose();

    expect(serialize).toHaveBeenCalledTimes(1);
    expect(readFileSync(filePath, 'utf8')).toBe('{"value":3}\n');
  });

  it('flushes immediately when flushNow is requested', async () => {
    const filePath = createTempPath('state.json');
    const state = { value: 7 };
    const persistence = new BufferedJsonFile(filePath, {
      getValue: () => state,
      delayMs: 1000
    });

    await persistence.flushNow();

    expect(readFileSync(filePath, 'utf8')).toBe('{\n  "value": 7\n}\n');
  });

  it('keeps the last good file and retries failed writes at shutdown', async () => {
    const path = createTempPath('state.json');
    writeFileSync(path, '{"old":true}');
    const serialize = vi
      .fn(() => '{"new":true}')
      .mockImplementationOnce(() => {
        throw new Error('serialization failed');
      });
    const file = new BufferedJsonFile(path, { getValue: () => ({}), serialize });
    await expect(file.flushNow()).rejects.toThrow('serialization failed');
    expect(readFileSync(path, 'utf8')).toBe('{"old":true}');
    await file.flushPendingOnDispose();
    expect(readFileSync(path, 'utf8')).toBe('{"new":true}');
  });

  it('removes a failed sibling temp file and commits the newest value after recovery', async () => {
    const path = createTempPath('state.json');
    mkdirSync(path);
    let value = 1;
    const file = new BufferedJsonFile(path, { getValue: () => value });
    await expect(file.flushNow()).rejects.toThrow();
    expect(readdirSync(join(path, '..'))).toEqual(['state.json']);
    renameSync(path, path + '.moved');
    value = 2;
    await file.flushPendingOnDispose();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toBe(2);
  });

  it('serializes racing edits and flushes the latest revision', async () => {
    const path = createTempPath('state.json');
    let value = 1;
    const file = new BufferedJsonFile(path, { getValue: () => value });
    const first = file.flushNow();
    value = 2;
    file.scheduleWrite();
    await Promise.all([first, file.flushPendingOnDispose()]);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toBe(2);
  });

  it('retries the latest revision once when shutdown joins an in-flight failed save', async () => {
    const path = createTempPath('queue.json');
    writeFileSync(path, '[0]');
    const serialize = vi.fn((value: number[]) => JSON.stringify(value));
    let revision = 1;
    const file = new BufferedJsonFile(path, { getValue: () => [revision], serialize });
    vi.mocked(rename).mockRejectedValueOnce(Object.assign(Error('busy'), { code: 'EBUSY' }));
    const first = file.flushNow();
    revision = 2;
    file.scheduleWrite();
    const result = await Promise.allSettled([
      first,
      file.flushPendingOnDispose(),
      file.flushPendingOnDispose()
    ]);
    expect(result.map((entry) => entry.status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
    expect(serialize.mock.calls).toEqual([[[1]], [[2]]]);
    expect(readFileSync(path, 'utf8')).toBe('[2]');
    expect(readdirSync(join(path, '..'))).toEqual(['queue.json']);
  });

  it('stops after the final shutdown retry and preserves the old file on persistent failure', async () => {
    const path = createTempPath('state.json');
    writeFileSync(path, '0');
    const getValue = vi.fn(() => 1);
    const file = new BufferedJsonFile(path, { getValue });
    vi.mocked(rename).mockRejectedValueOnce(Error('denied')).mockRejectedValueOnce(Error('denied'));
    const result = await Promise.allSettled([file.flushNow(), file.flushPendingOnDispose()]);
    expect(result.map((entry) => entry.status)).toEqual(['rejected', 'rejected']);
    expect(getValue).toHaveBeenCalledTimes(2);
    expect(readFileSync(path, 'utf8')).toBe('0');
    expect(readdirSync(join(path, '..'))).toEqual(['state.json']);
  });

  it('distinguishes read errors from corrupt data without replacing an unreadable file', async () => {
    const path = createTempPath('locked.json');
    mkdirSync(path);
    const loaded = loadJsonFileState(path, { createFallback: () => 0, deserialize: Number });
    expect(loaded).toEqual({ value: 0, needsRewrite: false, wasMissing: false });
    renameSync(path, path + '.moved');
    const file = new BufferedJsonFile(path, { getValue: () => 123 });
    await expect(file.flushNow()).rejects.toThrow('unreadable');
    expect(existsSync(path)).toBe(false);
  });

  it('flushes pending writes during dispose', async () => {
    const filePath = createTempPath('state.json');
    const state = { value: 9 };
    const persistence = new BufferedJsonFile(filePath, {
      getValue: () => state,
      delayMs: 1000
    });

    persistence.scheduleWrite();
    await persistence.flushPendingOnDispose();

    expect(readFileSync(filePath, 'utf8')).toBe('{\n  "value": 9\n}\n');
  });
});

describe('loadJsonFileState', () => {
  it('backs up corrupt JSON and rewrites fallback data', async () => {
    const filePath = createTempPath('state.json');
    writeFileSync(filePath, '{"broken":', 'utf8');

    const loaded = loadJsonFileState(filePath, {
      createFallback: () => ({ value: 10 }),
      deserialize: (value) => value as { value: number },
      now: () => new Date('2026-05-16T10:00:00.000Z')
    });

    expect(loaded.value).toEqual({ value: 10 });
    expect(loaded.needsRewrite).toBe(true);
    expect(loaded.backupPath).toContain('.corrupt-2026-05-16T10-00-00-000Z');
    expect(loaded.backupPath && existsSync(loaded.backupPath)).toBe(true);

    const persistence = new BufferedJsonFile(filePath, {
      getValue: () => loaded.value
    });
    await persistence.flushNow();

    expect(readFileSync(filePath, 'utf8')).toBe('{\n  "value": 10\n}\n');
  });
});
