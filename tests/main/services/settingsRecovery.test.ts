import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  utimesSync
} from 'node:fs';
import { rename } from 'fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { SettingsService } from '@main/services/settingsService';
import { recoverSettings } from '@main/services/settingsRecovery';
import { HistoryService } from '@main/services/historyService';
import { QueueService } from '@main/services/queueService';
import { expireLogs } from '@main/services/logRetention';
import type { DownloadService } from '@main/services/downloadService';

const prompt = vi.hoisted(() =>
  vi.fn<(options: Electron.MessageBoxOptions) => Promise<{ response: number }>>()
);
vi.mock('electron', () => ({
  app: { getPath: () => '/downloads', getLocale: () => 'en_US' },
  dialog: { showMessageBox: prompt },
  webContents: { getAllWebContents: () => [] }
}));
vi.mock('@main/appIdentity', () => ({ APP_NAME: 'Fixture' }));
vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>();
  return { ...actual, rename: vi.fn(actual.rename) };
});
const denied = vi.hoisted(() => ({ file: '' }));
vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return {
    ...actual,
    readFileSync: (...args: Parameters<typeof actual.readFileSync>) => {
      if (denied.file === args[0]) throw Object.assign(Error('denied'), { code: 'EACCES' });
      return actual.readFileSync(...args);
    }
  };
});
let dir: string;
const path = (name: string): string => join(dir, name);
const healthy = JSON.stringify({
  historyLimitItems: 1000,
  removeCompletedItems: false,
  recordHistory: false,
  logRetentionDays: 0
});
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cosmo-policy-'));
});
afterEach(() => {
  denied.file = '';
  rmSync(dir, { recursive: true, force: true });
});

it.each([
  'broken',
  'shape',
  'wrong-type',
  'partial',
  'wrong-policy',
  'denied',
  'missing',
  'healthy'
])('preserves other files across two launches with %s settings', async (mode) => {
  const file = path('settings.json');
  const raw =
    mode === 'wrong-type'
      ? '{"theme":42}'
      : mode === 'partial'
        ? '{"theme":"light"}'
        : mode === 'broken'
          ? healthy.slice(0, -2)
          : mode === 'shape'
            ? '[]'
            : mode === 'wrong-policy'
              ? '{"historyLimitItems":null}'
              : healthy;
  if (mode !== 'missing') writeFileSync(file, raw);
  const rows = Array.from({ length: 600 }, (_, i) => ({
    id: 'r' + i,
    status: 'completed',
    metadata: { url: 'https://example.invalid/' + i },
    createdAt: new Date(100000 + i).toISOString()
  }));
  writeFileSync(path('history.json'), JSON.stringify(rows));
  writeFileSync(path('queue.json'), JSON.stringify(rows.slice(0, 5)));
  mkdirSync(path('logs'));
  const log = path('logs/old.log');
  writeFileSync(log, 'keep');
  utimesSync(log, 1, 1);
  for (let i = 0; i < 2; i++) {
    const settings = new SettingsService(file);
    if (mode === 'denied') denied.file = file;
    const current = settings.get();
    denied.file = '';
    if (mode === 'wrong-type') expect(settings.recovery).toBe('invalid');
    if (mode === 'partial')
      expect(current).toMatchObject({
        automaticUpdates: false,
        recordHistory: false,
        rememberRecentSearches: false,
        theme: 'light'
      });
    const history = new HistoryService(
      path('history.json'),
      () => current.historyLimitItems,
      undefined,
      () => current.recordHistory !== false
    );
    const queue = new QueueService({} as DownloadService, history, path('queue.json'), undefined, {
      getSettings: () => current
    });
    await expireLogs(path('logs'), current.logRetentionDays ?? 7);
    history.recordFetch({
      status: 'fetched',
      settings: current,
      metadata: history.get()[0].metadata,
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      logPath: log
    });
    await Promise.all([queue.dispose(), history.dispose(), settings.dispose()]);
    const persisted = JSON.parse(readFileSync(path('history.json'), 'utf8')) as typeof rows;
    expect(persisted).toHaveLength(600);
    expect(
      persisted.map(({ id, status, metadata, createdAt }) => ({
        id,
        status,
        url: metadata.url,
        createdAt
      }))
    ).toEqual(
      rows
        .map(({ id, status, metadata, createdAt }) => ({
          id,
          status,
          url: metadata.url,
          createdAt
        }))
        .reverse()
    );
    expect(JSON.parse(readFileSync(path('queue.json'), 'utf8'))).toHaveLength(5);
    expect(readFileSync(log, 'utf8')).toBe('keep');
    if (mode === 'missing') expect(existsSync(file)).toBe(false);
    else expect(readFileSync(file, 'utf8')).toBe(raw);
  }
});

it.each(['retry', 'continue', 'invalid-choice'])(
  'limits the denied-access dialog and handles %s safely',
  async (action) => {
    const file = path('settings.json');
    writeFileSync(file, healthy);
    denied.file = file;
    const service = new SettingsService(file);
    prompt.mockReset().mockImplementationOnce(async () => {
      if (action === 'retry') denied.file = '';
      return { response: action === 'retry' ? 0 : action === 'continue' ? 1 : 2 };
    });
    await recoverSettings(service);
    expect(prompt).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        buttons: ['Retry', 'Continue safely'],
        cancelId: 1,
        defaultId: 1,
        detail: expect.not.stringContaining('Restore safe defaults')
      })
    );
    if (action === 'retry') {
      expect(service.recovery).toBeUndefined();
      expect(service.get().historyLimitItems).toBe(1000);
    } else {
      expect(service.recovery).toBe('denied');
      await expect(service.update({ theme: 'light' })).rejects.toThrow('protected');
    }
    await service.dispose();
    denied.file = '';
    expect(readFileSync(file, 'utf8')).toBe(healthy);
    expect(readdirSync(dir)).toEqual(['settings.json']);
  }
);

it('offers safe continuation after a failed recovery write and never retries at shutdown', async () => {
  const file = path('settings.json');
  writeFileSync(file, '{');
  const service = new SettingsService(file);
  prompt.mockReset().mockResolvedValueOnce({ response: 2 }).mockResolvedValueOnce({ response: 1 });
  vi.mocked(rename).mockRejectedValueOnce(Object.assign(Error('denied'), { code: 'EACCES' }));
  await recoverSettings(service);
  expect(prompt).toHaveBeenCalledTimes(2);
  expect(prompt.mock.calls[1][0]).toMatchObject({
    message: expect.stringContaining('could not save'),
    cancelId: 1,
    defaultId: 1
  });
  expect(service.recovery).toBe('invalid');
  await service.dispose();
  expect(readFileSync(file, 'utf8')).toBe('{');
  const remaining = readdirSync(dir);
  expect(remaining.some((name) => name.endsWith('.tmp'))).toBe(false);
  const backup = remaining.find((name) => name.startsWith('settings.json.corrupt-'));
  expect(backup).toBeDefined();
  expect(readFileSync(path(backup!), 'utf8')).toBe('{');
});

it('retries an access error without touching the original', async () => {
  const file = path('settings.json');
  writeFileSync(file, healthy);
  denied.file = file;
  const s = new SettingsService(file);
  expect(s.get().recordHistory).toBe(false);
  await expect(s.update({ theme: 'light' })).rejects.toThrow();
  denied.file = '';
  s.retryRecovery();
  expect(s.recovery).toBeUndefined();
  expect(s.get().historyLimitItems).toBe(1000);
  await s.dispose();
  expect(readFileSync(file, 'utf8')).toBe(healthy);
});

it('persists safe restoration only after deliberate recovery and preserves corrupt bytes', async () => {
  const file = path('settings.json');
  writeFileSync(file, '{');
  const s = new SettingsService(file);
  expect(s.get().automaticUpdates).toBe(false);
  expect(s.recovery).toBe('invalid');
  await s.restoreSafeDefaults();
  expect(s.recovery).toBeUndefined();
  await s.dispose();
  const fresh = new SettingsService(file);
  expect(fresh.get()).toMatchObject({
    recordHistory: false,
    removeCompletedItems: false,
    logRetentionDays: 0,
    historyRetentionDays: 0,
    rememberRecentSearches: false
  });
  expect(fresh.recovery).toBeUndefined();
  expect(readFileSync(path(readdirSync(dir).find((n) => n.includes('.corrupt-'))!), 'utf8')).toBe(
    '{'
  );
  await fresh.dispose();
});
