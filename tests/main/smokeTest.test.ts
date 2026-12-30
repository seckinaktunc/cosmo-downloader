import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachSmokeTestHandlers, prepareSmokeProfile } from '../../src/main/smokeTest';

function harness(): {
  exit: ReturnType<typeof vi.fn>;
  ipc: EventEmitter;
  webContents: EventEmitter;
  verify: ReturnType<typeof vi.fn>;
} {
  const exit = vi.fn();
  const ipc = new EventEmitter();
  const webContents = Object.assign(new EventEmitter(), { ipc });
  const mainWindow = Object.assign(new EventEmitter(), { webContents });
  const verify = vi.fn().mockResolvedValue(undefined);
  attachSmokeTestHandlers({ exit }, mainWindow as unknown as BrowserWindow, verify);
  return { exit, ipc, webContents, verify };
}

describe('packaged readiness proof', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('limits stalled readiness checks and ignores late renderer events', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { exit, webContents, verify } = harness();
    vi.advanceTimersByTime(60_000);
    if (process.platform === 'linux') expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100_000);
    webContents.emit('did-finish-load');
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not open an ordinary profile in smoke mode', () => {
    vi.stubEnv('COSMO_SMOKE_PROFILE', undefined);
    expect(() => prepareSmokeProfile({} as never)).toThrow(/disposable profile/);
  });

  it('requires a real isolation signal then checks the mounted application', async () => {
    const { exit, ipc, webContents, verify } = harness();
    ipc.emit('cosmo:smoke-sandbox', {}, true, true);
    webContents.emit('did-finish-load');
    expect(exit).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(verify).toHaveBeenCalledOnce();
  });

  it.each([
    [false, true],
    [true, false]
  ])('rejects sandbox %s and isolation %s before running checks', (sandbox, isolated) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { exit, ipc, webContents, verify } = harness();
    ipc.emit('cosmo:smoke-sandbox', {}, sandbox, isolated);
    webContents.emit('did-finish-load');
    expect(exit).toHaveBeenCalledWith(1);
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not report success on a rendered page with a failed tool check', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { exit, ipc, webContents, verify } = harness();
    verify.mockRejectedValueOnce(new Error('Broken binary'));
    ipc.emit('cosmo:smoke-sandbox', {}, true, true);
    webContents.emit('did-finish-load');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  });

  it('stops once when the renderer fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { exit, webContents } = harness();
    webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED');
    webContents.emit('did-finish-load');
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});
