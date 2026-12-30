import {
  DEFAULT_SEARCH_SETTINGS,
  MAX_QUERY_LENGTH,
  MAX_RECENT_SEARCHES,
  isSearchProvider,
  isSearchQuery,
  type LocalSearchRequest,
  type LocalSearchResults,
  type SearchPage,
  type SearchRequest,
  type SearchSettings
} from '../../shared/search';
import type { IpcResult } from '../../shared/types';
import { fail, ok } from '../utils/ipcResult';
import { loadJsonFileState, replaceFile, toPrettyJson } from '../utils/jsonFileState';
import { killProcessTree, spawnProcess } from '../utils/process';
import type { BinaryService } from './binaryService';
import type { HistoryService } from './historyService';
import type { QueueService } from './queueService';
import { searchLibrary } from './localSearch';
import { parseSearchPage, searchArgs } from './searchProvider';

function readSettings(value: unknown, limit = MAX_RECENT_SEARCHES): SearchSettings {
  const data = value as Partial<SearchSettings> | null;
  return {
    provider: isSearchProvider(data?.provider) ? data.provider : null,
    includeQueue: data?.includeQueue !== false,
    includeHistory: data?.includeHistory !== false,
    recent: Array.isArray(data?.recent)
      ? data.recent
          .filter(isSearchQuery)
          .slice(0, limit)
          .map(({ provider, query }) => ({ provider, query }))
      : []
  };
}

export class SearchService {
  private settings?: SearchSettings;
  private writes = Promise.resolve();
  private children = new Set<Promise<void>>();
  private active?: { requestId: string; cancel: () => void };

  constructor(
    private readonly binaries: Pick<BinaryService, 'getPaths'>,
    private readonly queue: Pick<QueueService, 'getSnapshot'>,
    private readonly history: Pick<HistoryService, 'get' | 'getVisibility'>,
    private readonly path: string,
    private readonly recentLimit: () => number = () => MAX_RECENT_SEARCHES
  ) {}

  getSettings(): SearchSettings {
    this.settings ??= loadJsonFileState(this.path, {
      createFallback: () => DEFAULT_SEARCH_SETTINGS,
      deserialize: (value) => readSettings(value, this.recentLimit())
    }).value;
    return this.settings;
  }

  async saveSettings(settings: SearchSettings): Promise<IpcResult<null>> {
    this.getSettings();
    const next = readSettings(settings, this.recentLimit());
    const write = this.writes.then(async () => {
      await replaceFile(this.path, toPrettyJson(next));
      this.settings = next;
    });
    this.writes = write.catch(() => undefined);
    try {
      await write;
      return ok(null);
    } catch {
      return fail('UNKNOWN', 'Unable to save search preferences.');
    }
  }

  local(request: LocalSearchRequest): IpcResult<LocalSearchResults> {
    if (
      !request ||
      typeof request.query !== 'string' ||
      !request.query.trim() ||
      request.query.length > MAX_QUERY_LENGTH ||
      ![request.queueLimit, request.historyLimit].every(
        (limit) => Number.isSafeInteger(limit) && limit >= 0
      ) ||
      !Array.isArray(request.urls) ||
      request.urls.some((url) => typeof url !== 'string')
    )
      return fail('VALIDATION_ERROR', 'Invalid local search.');
    return ok(
      searchLibrary(
        request,
        this.queue.getSnapshot().items,
        this.history.get(),
        this.history.getVisibility?.()
      )
    );
  }

  cancel(requestId: string): void {
    if (this.active && this.active.requestId === requestId) this.active.cancel();
  }

  async search(request: SearchRequest): Promise<IpcResult<SearchPage>> {
    if (
      !isSearchQuery(request) ||
      typeof request.requestId !== 'string' ||
      !request.requestId ||
      !Number.isSafeInteger(request.offset) ||
      request.offset < 0
    ) {
      return fail('VALIDATION_ERROR', 'Invalid media search.');
    }
    this.active?.cancel();
    let command: string;
    try {
      command = this.binaries.getPaths().ytdlp;
    } catch {
      return fail('BINARY_MISSING', 'Search tools are unavailable.');
    }

    // yt-dlp can run as a launcher plus a worker. Stop both when typing supersedes a search.
    try {
      const child = spawnProcess(command, searchArgs(request), {
        detached: process.platform !== 'win32'
      });
      const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
      this.children.add(closed);
      void closed.then(() => this.children.delete(closed));
      return await new Promise<IpcResult<SearchPage>>((resolve) => {
        let stdout = '';
        let stdoutBytes = 0;
        const maxPageBytes = 2 * 1024 * 1024;
        const finish = (result: IpcResult<SearchPage>): void => {
          if (this.active !== job) return;
          clearTimeout(timer);
          stdout = '';
          this.active = undefined;
          resolve(result);
        };
        const job = {
          requestId: request.requestId,
          cancel: (): void => {
            killProcessTree(child);
            finish(fail('CANCELLED', 'Search cancelled.'));
          }
        };
        this.active = job;
        const timer = setTimeout(() => {
          killProcessTree(child);
          finish(fail('PROCESS_FAILED', 'Search timed out.'));
        }, 20_000);
        child.stderr.resume();
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (data: string) => {
          if (this.active !== job) return;
          stdoutBytes += Buffer.byteLength(data);
          if (stdoutBytes > maxPageBytes) {
            finish(fail('PROCESS_FAILED', 'Search response exceeds the size limit.'));
            killProcessTree(child);
            return;
          }
          stdout += data;
        });
        child.on('error', () => finish(fail('PROCESS_FAILED', 'Unable to start search.')));
        child.on('close', (code) => {
          if (this.active !== job) return;
          if (code !== 0) return finish(fail('PROCESS_FAILED', 'Search failed.'));
          try {
            finish(ok(parseSearchPage(request.provider, stdout)));
          } catch {
            finish(fail('PROCESS_FAILED', 'Invalid search response.'));
          }
        });
      });
    } catch {
      return fail('PROCESS_FAILED', 'Unable to start search.');
    }
  }

  async dispose(): Promise<void> {
    this.active?.cancel();
    await Promise.all([this.writes, ...this.children]);
  }
}
