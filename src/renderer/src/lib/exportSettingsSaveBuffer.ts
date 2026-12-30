import type { ExportSettings, IpcResult } from '../../../shared/types';

type PendingEdit = {
  settings?: ExportSettings;
  accepted: Promise<ExportSettings | undefined>;
  done: Promise<void>;
};

// Submit edits in input order. Only disk persistence is debounced. A newer edit
// must survive an older reply, including snapshots received during a save.
export function createExportSettingsSaveBuffer<T>(
  persist: (id: string, settings: ExportSettings) => Promise<IpcResult<T>>,
  onFailure: (
    id: string,
    message: string,
    isCurrent: () => boolean,
    previous?: ExportSettings
  ) => Promise<void>
): {
  save: (id: string, settings: ExportSettings, previous?: ExportSettings) => Promise<void>;
  current: (id: string) => ExportSettings | undefined;
  flush: () => Promise<boolean>;
} {
  const pending = new Map<string, PendingEdit>();
  let failures = 0;

  function save(id: string, settings: ExportSettings, previous?: ExportSettings): Promise<void> {
    const prior = pending.get(id)?.accepted ?? previous;
    const response = persist(id, settings).catch(() => ({
      ok: false as const,
      error: { message: 'Unable to save export settings.' }
    }));
    // Submissions stay immediate, but a failed reload must roll back to the
    // last accepted edit, even when multiple replies arrived out of order.
    const accepted = response.then((result) => (result.ok ? settings : prior));
    const done = response.then(async (result) => {
      const entry = pending.get(id);
      if (entry?.done !== done) return;
      if (!result.ok) {
        // Let the reload restore the saved value, but keep starts waiting until
        // rollback finishes. A newer edit can supersede the reload too.
        entry.settings = undefined;
        const isCurrent = (): boolean => pending.get(id) === entry;
        try {
          const fallback = await accepted;
          if (isCurrent()) await onFailure(id, result.error.message, isCurrent, fallback);
        } finally {
          if (isCurrent()) {
            failures++;
            pending.delete(id);
          }
        }
        return;
      }
      pending.delete(id);
    });
    pending.set(id, { settings, done, accepted });
    return done;
  }

  return {
    save,
    current: (id) => pending.get(id)?.settings,
    async flush(): Promise<boolean> {
      // An edit submitted while we wait might also finish before the first one.
      const before = failures;
      while (pending.size) await Promise.all(Array.from(pending.values(), (entry) => entry.done));
      return failures === before;
    }
  };
}
