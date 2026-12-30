import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { killProcessTree, spawnProcess } from '@main/utils/process';

const { spawn, signal } = vi.hoisted(() => ({ spawn: vi.fn(), signal: vi.fn() }));
vi.mock('child_process', () => ({ spawn }));

function worker(pid = 31001, detached = true): ReturnType<typeof spawnProcess> {
  const child = Object.assign(new EventEmitter(), {
    pid,
    kill: vi.fn(),
    exitCode: null,
    signalCode: null
  });
  spawn.mockReturnValueOnce(child);
  return spawnProcess('fixture', [], { detached });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('process', { ...process, platform: 'linux', kill: signal });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('POSIX cancellation', () => {
  it('escalates once only for a detached worker that ignored termination', () => {
    const stalled = worker();
    const other = worker(31002);
    killProcessTree(stalled);
    vi.advanceTimersByTime(1500);
    expect(signal.mock.calls).toEqual([[-31001, 'SIGTERM']]);
    vi.advanceTimersByTime(5000);
    killProcessTree(stalled);
    expect(signal.mock.calls).toEqual([
      [-31001, 'SIGTERM'],
      [-31001, 'SIGKILL']
    ]);
    expect(other.kill).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['exit', 'close'])('disarms on %s before the identifier can be reused', (event) => {
    const first = worker();
    killProcessTree(first);
    first.emit(event, 0, null);
    expect(vi.getTimerCount()).toBe(0);
    const replacement = worker();
    killProcessTree(first);
    vi.advanceTimersByTime(5000);
    expect(signal.mock.calls).toEqual([[-31001, 'SIGTERM']]);
    expect(replacement.kill).not.toHaveBeenCalled();
  });

  it.each([{ pid: 31002 }, { exitCode: 0 }, { signalCode: 'SIGTERM' }])(
    'rechecks the live handle even before the closing callback (%j)',
    (change) => {
      const child = worker();
      killProcessTree(child);
      Object.assign(child, change);
      vi.advanceTimersByTime(5000);
      expect(signal.mock.calls).toEqual([[-31001, 'SIGTERM']]);
      expect(child.kill).not.toHaveBeenCalled();
    }
  );

  it('never signals a process group for an attached process or an unowned identifier', () => {
    const attached = worker(31001, false);
    killProcessTree(attached);
    vi.advanceTimersByTime(5000);
    expect(signal).not.toHaveBeenCalled();
    expect(attached.kill).toHaveBeenCalledExactlyOnceWith('SIGTERM');
  });
});
