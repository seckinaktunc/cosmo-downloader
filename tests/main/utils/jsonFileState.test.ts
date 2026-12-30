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
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferedJsonFile, loadJsonFileState } from '@main/utils/jsonFileState';

const tempDirs: string[] = [];

function createTempPath(filename: string): string {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-json-state-'));
  tempDirs.push(directory);
  return join(directory, filename);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

describe('BufferedJsonFile', () => {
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
