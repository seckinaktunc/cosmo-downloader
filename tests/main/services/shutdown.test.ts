import { it, vi, expect } from 'vitest';
import { drainAndFlush } from '@main/services/shutdown';

it('joins all producers before flushing and cannot hang on a stuck process', async () => {
  const log: string[] = [];
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const stop = async (): Promise<void> => {
      await Promise.resolve();
      log.push('stopped');
    };
    const persist = async (): Promise<void> => {
      log.push('saved');
    };
    await drainAndFlush([stop, () => new Promise(() => {})], [persist], 30);
    expect(log).toEqual(['stopped', 'saved']);
    expect(warning).toHaveBeenCalledWith('Cosmo shutdown timed out.');
  } finally {
    warning.mockRestore();
  }
});
it('still flushes if cancellation throws', async () => {
  const saved = vi.fn(async () => {});
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await drainAndFlush(
      [
        async () => {
          throw Error('cancel');
        }
      ],
      [saved]
    );
    expect(saved).toHaveBeenCalledOnce();
  } finally {
    warning.mockRestore();
  }
});
