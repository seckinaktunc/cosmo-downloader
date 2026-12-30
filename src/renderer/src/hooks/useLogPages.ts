import { useCallback, useEffect, useState } from 'react';
import type { DownloadLogAppend, DownloadLogReadResult } from '@shared/types';
import { appendLogPage, readLogPage, type LogPages } from '@renderer/lib/logPages';

async function readPage(logPath: string, before: number | null): Promise<DownloadLogReadResult> {
  const result = await window.cosmo.logs.read({ logPath, before, maxBytes: 16 * 1024 });
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useLogPages(logPath: string): {
  pages: LogPages | null;
  error?: string;
  loadOlder: () => void;
  retry: () => void;
} {
  const [pages, setPages] = useState<LogPages | null>(null);
  const [error, setError] = useState<string>();
  const [older, setOlder] = useState<number>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => {
    // A compacted log has new byte offsets. Discard any outstanding page reads.
    setOlder(undefined);
    setPages(null);
    setError(undefined);
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let pending: DownloadLogAppend[] | null = [];
    const unsubscribe = window.cosmo.logs.onAppend((event) => {
      if (event.logPath !== logPath) return;
      if (pending) pending.push(event);
      else setPages((current) => current && appendLogPage(current, event));
    });
    const stopReset = window.cosmo.logs.onReset((path) => {
      if (path === logPath) reload();
    });

    async function load(): Promise<void> {
      let initial: LogPages = { blocks: [], before: 0, size: 0 };
      try {
        initial = readLogPage(await readPage(logPath, null));
      } catch (cause) {
        if (!cancelled) setError(errorMessage(cause));
      }
      if (cancelled) return;
      setPages((pending ?? []).reduce(appendLogPage, initial));
      pending = null;
    }
    void load();
    return () => {
      cancelled = true;
      unsubscribe();
      stopReset();
    };
  }, [logPath, reload, revision]);

  useEffect(() => {
    if (!older) return;
    let cancelled = false;
    void readPage(logPath, older)
      .then((result) => {
        if (!cancelled)
          setPages((current) =>
            current && current.before === older ? readLogPage(result, current) : current
          );
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setOlder(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [logPath, older, revision]);

  const before = pages?.before;
  const loadOlder = useCallback(() => {
    if (before && !error) setOlder(before);
  }, [before, error]);
  function retry(): void {
    if (!before) return reload();
    setError(undefined);
    setOlder(before);
  }
  return { pages, error, loadOlder, retry };
}
