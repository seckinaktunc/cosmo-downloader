import { describe, expect, it, vi } from 'vitest';
import { ChildProcess, spawn } from 'child_process';
import {
  getNotaryInfoArgs,
  getNotarySubmitArgs,
  notarizeMacApp
} from '../../scripts/notarize-mac-app.mjs';

vi.mock('child_process', async (original) => ({
  ...(await original<typeof import('child_process')>()),
  spawn: vi.fn()
}));

const apiKeyEnv = {
  APPLE_API_KEY: '/tmp/AuthKey_TEST123456.p8',
  APPLE_API_KEY_ID: 'TEST123456',
  APPLE_API_ISSUER: 'issuer-id'
};

type NotarizeOptions = NonNullable<Parameters<typeof notarizeMacApp>[0]>;
type CommandRunner = NonNullable<NotarizeOptions['commandRunner']>;

describe('getNotarySubmitArgs', () => {
  it('uses App Store Connect API key credentials when available', () => {
    expect(getNotarySubmitArgs('/tmp/Cosmo Downloader.zip', apiKeyEnv)).toEqual([
      'notarytool',
      'submit',
      '/tmp/Cosmo Downloader.zip',
      '--key',
      '/tmp/AuthKey_TEST123456.p8',
      '--key-id',
      'TEST123456',
      '--issuer',
      'issuer-id',
      '--output-format',
      'json'
    ]);
  });

  it('builds the notary info lookup command for polling', () => {
    expect(getNotaryInfoArgs('submission-id', apiKeyEnv)).toEqual([
      'notarytool',
      'info',
      'submission-id',
      '--key',
      '/tmp/AuthKey_TEST123456.p8',
      '--key-id',
      'TEST123456',
      '--issuer',
      'issuer-id',
      '--output-format',
      'json'
    ]);
  });
});

describe('notarizeMacApp', () => {
  it('terminates a stalled native command once and cleans up on deadline', async () => {
    vi.useFakeTimers();
    const child = new ChildProcess();
    const kill = vi.spyOn(child, 'kill').mockReturnValue(true);
    vi.mocked(spawn).mockReturnValueOnce(child);
    const removeTempDir = vi.fn(async () => {});
    try {
      const result = notarizeMacApp({
        appPath: '/tmp/Fixture.app',
        env: apiKeyEnv,
        platform: 'darwin',
        timeoutMs: 120_000,
        createTempDir: async () => '/tmp/notary-test',
        removeTempDir
      });
      const outcome = expect(result).rejects.toThrow('ditto timed out');
      await vi.advanceTimersByTimeAsync(119_999);
      expect(kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(kill).toHaveBeenCalledExactlyOnceWith('SIGKILL');
      await outcome;
      expect(removeTempDir).toHaveBeenCalledExactlyOnceWith('/tmp/notary-test');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      kill.mockRestore();
      vi.useRealTimers();
    }
  });

  it('shares the full six-hour deadline between a large archive, upload, polling and staple', async () => {
    const minute = 60_000;
    let elapsed = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    const commandRunner = vi.fn<CommandRunner>(async (_cmd, args) => {
      elapsed += (args[1] === 'submit' ? 120 : 50) * minute;
      const response = args[1] === 'submit' ? { id: 'fixture' } : { status: 'accepted' };
      return { stdout: JSON.stringify(response), stderr: '' };
    });
    try {
      await notarizeMacApp({
        appPath: '/tmp/Large.app',
        env: apiKeyEnv,
        platform: 'darwin',
        commandRunner,
        createTempDir: async () => '/tmp/notary-test',
        removeTempDir: async () => {}
      });
      expect(commandRunner.mock.calls.map(([, , options]) => options.timeoutMs / minute)).toEqual([
        360, 310, 190, 140
      ]);
    } finally {
      clock.mockRestore();
    }
  });
  it.each([
    [
      'timeout',
      {
        APPLE_ID: 'test@example.invalid',
        APPLE_TEAM_ID: 'TEST_TEAM',
        APPLE_APP_SPECIFIC_PASSWORD: 'dummy-password'
      }
    ],
    ['failure', apiKeyEnv]
  ] as const)(
    'redacts echoed authentication values on %s and still removes temporary files',
    async (failure, env) => {
      const commandRunner = vi
        .fn<CommandRunner>()
        .mockResolvedValueOnce({ stdout: '', stderr: '' })
        .mockImplementationOnce(async (command, args) => {
          throw new Error(`${command} ${args.join(' ')} ${failure} from notarytool`);
        });
      const removeTempDir = vi.fn(async () => {});
      const result = notarizeMacApp({
        appPath: '/tmp/Fixture.app',
        env,
        platform: 'darwin',
        commandRunner,
        createTempDir: async () => '/tmp/notary-test',
        removeTempDir
      });
      await expect(result).rejects.toThrow(`${failure} from notarytool`);
      for (const secret of Object.values(env)) await expect(result).rejects.not.toThrow(secret);
      expect(removeTempDir).toHaveBeenCalledWith('/tmp/notary-test');
    }
  );

  it('submits, polls, and staples an accepted app', async () => {
    const commandRunner = vi
      .fn<CommandRunner>()
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ id: 'submission-id' }), stderr: '' })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ status: 'In Progress' }), stderr: '' })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ status: 'Accepted' }), stderr: '' })
      .mockResolvedValueOnce({ stdout: '', stderr: '' });
    const delay = vi.fn(async () => {});
    const removeTempDir = vi.fn(async () => {});

    await expect(
      notarizeMacApp({
        appPath: '/tmp/Cosmo Downloader.app',
        env: apiKeyEnv,
        platform: 'darwin',
        pollIntervalMs: 1,
        timeoutMs: 10_000,
        commandRunner,
        delay,
        createTempDir: async () => '/tmp/notary-temp',
        removeTempDir
      })
    ).resolves.toBeUndefined();

    expect(commandRunner).toHaveBeenNthCalledWith(
      1,
      'ditto',
      expect.arrayContaining(['--keepParent', 'Cosmo Downloader.app']),
      expect.objectContaining({ cwd: '/tmp' })
    );
    expect(commandRunner).toHaveBeenNthCalledWith(
      2,
      'xcrun',
      expect.arrayContaining(['notarytool', 'submit']),
      expect.any(Object)
    );
    expect(commandRunner).toHaveBeenNthCalledWith(
      5,
      'xcrun',
      expect.arrayContaining(['stapler', 'staple', '-v', '/tmp/Cosmo Downloader.app']),
      expect.any(Object)
    );
    expect(delay).toHaveBeenCalledTimes(1);
    expect(removeTempDir).toHaveBeenCalledWith('/tmp/notary-temp');
  });

  it('keeps validation messages without echoing credentials in JSON or status output', async () => {
    const env = { ...apiKeyEnv, APPLE_API_KEY: 'fixture\\private.p8' };
    const commandRunner = vi
      .fn<CommandRunner>()
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ id: env.APPLE_API_KEY_ID }), stderr: '' })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ status: 'Invalid' }), stderr: '' })
      .mockResolvedValueOnce({
        stdout: JSON.stringify({ message: 'Bad signature', key: env.APPLE_API_KEY }),
        stderr: ''
      });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const result = notarizeMacApp({
        appPath: '/tmp/Fixture.app',
        env,
        platform: 'darwin',
        commandRunner,
        createTempDir: async () => '/tmp/notary-test',
        removeTempDir: async () => {}
      });
      await expect(result).rejects.toThrow('Bad signature');
      await expect(result).rejects.not.toThrow('private.p8');
      await expect(result).rejects.not.toThrow(env.APPLE_API_KEY_ID);
      expect(log.mock.calls.flat().join(' ')).not.toContain(env.APPLE_API_KEY_ID);
    } finally {
      log.mockRestore();
    }
  });

  it('downloads the Apple log when notarization becomes invalid', async () => {
    const commandRunner = vi
      .fn<CommandRunner>()
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ id: 'submission-id' }), stderr: '' })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ status: 'Invalid' }), stderr: '' })
      .mockResolvedValueOnce({ stdout: '{"issues":[{"message":"Bad signature"}]}', stderr: '' });

    await expect(
      notarizeMacApp({
        appPath: '/tmp/Cosmo Downloader.app',
        env: apiKeyEnv,
        platform: 'darwin',
        pollIntervalMs: 1,
        timeoutMs: 10_000,
        commandRunner,
        delay: async () => {},
        createTempDir: async () => '/tmp/notary-temp',
        removeTempDir: async () => {}
      })
    ).rejects.toThrow('Bad signature');

    expect(commandRunner).toHaveBeenNthCalledWith(
      4,
      'xcrun',
      expect.arrayContaining(['notarytool', 'log', 'submission-id']),
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    );
  });

  it('fails when Apple never returns an accepted status before the timeout', async () => {
    let fakeNow = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
    const delay = vi.fn(async (ms: number) => {
      fakeNow += ms;
    });

    const commandRunner = vi
      .fn<CommandRunner>()
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ id: 'submission-id' }), stderr: '' })
      .mockResolvedValue({ stdout: JSON.stringify({ status: 'In Progress' }), stderr: '' });

    try {
      await expect(
        notarizeMacApp({
          appPath: '/tmp/Cosmo Downloader.app',
          env: apiKeyEnv,
          platform: 'darwin',
          pollIntervalMs: 60_000,
          timeoutMs: 50,
          commandRunner,
          delay,
          createTempDir: async () => '/tmp/notary-temp',
          removeTempDir: async () => {}
        })
      ).rejects.toThrow('Timed out waiting for Apple notarization');
      expect(delay).toHaveBeenCalledExactlyOnceWith(50);
      expect(commandRunner).toHaveBeenCalledTimes(3);
    } finally {
      clock.mockRestore();
    }
  });
});
