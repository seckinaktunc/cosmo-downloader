type ShutdownTask = () => Promise<unknown>;

// Stop producers before the last persistence flush. Always run the flush,
// even when a child doesn't close within the shutdown budget.
export async function drainAndFlush(
  stop: ShutdownTask[],
  flush: ShutdownTask[],
  timeout = 8000
): Promise<void> {
  async function run(tasks: ShutdownTask[], ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const results = await Promise.race([
        Promise.allSettled(tasks.map(async (task) => task())),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), ms);
        })
      ]);
      if (!results) console.warn('Cosmo shutdown timed out.');
      else if (results.some((result) => result.status === 'rejected'))
        console.warn('A shutdown task failed.');
    } finally {
      clearTimeout(timer);
    }
  }
  await run(stop, timeout);
  await run(flush, timeout);
}
