import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MediaLogSource } from '../../../../../shared/types';
import { resolvePinnedLog } from '@renderer/v2/logSource';
import { useMediaOverview } from '@renderer/v2/mediaTabs';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useUiStore } from '@renderer/stores/uiStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import { useLogPages } from '@renderer/v2/useLogPages';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ButtonGroup } from '../ui/ButtonGroup';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../ui/Empty';
import { Icon } from '../ui/Icon';
import { MediaActions } from '../ui/MediaActions';
import { LogOutput } from './LogOutput';

function LogViewer({ source }: { source: MediaLogSource }): React.JSX.Element {
  const { t } = useTranslation();
  const { logPath } = source;
  const { pages, error, loadOlder, retry } = useLogPages(logPath);
  const [actionError, setActionError] = useState<string>();
  const [copying, setCopying] = useState(false);
  const [feedback, setFeedback] = useState<'copied' | 'copyFailed'>();

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 1500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function runAction(action: 'copy' | 'folder'): Promise<void> {
    setActionError(undefined);
    if (action === 'copy') setCopying(true);
    try {
      const response =
        action === 'copy'
          ? await window.cosmo.logs.copyAll({ logPath })
          : await window.cosmo.shell.openPath({ path: logPath });
      if (!response.ok) throw new Error(response.error.message);
      if (action === 'copy') setFeedback('copied');
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
      if (action === 'copy') setFeedback('copyFailed');
    } finally {
      if (action === 'copy') setCopying(false);
    }
  }

  return (
    <section className="flex h-full min-w-0 flex-col">
      <header className="flex min-w-0 items-center gap-2 border-b p-3">
        <Badge
          variant="outline"
          className="bg-foreground/5 text-muted-foreground"
          label={t(`logs.sources.${source.source}`)}
        />
        <span className="truncate font-medium select-text">
          {source.title || t('logs.unknownDownload')}
        </span>
      </header>
      {(error || actionError) && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b p-3 text-xs wrap-anywhere text-destructive select-text"
        >
          {error ?? actionError}
          {error && (
            <Button
              variant="outline"
              size="sm"
              icon="reload"
              label={t('mediaSearch.retry')}
              onClick={retry}
            />
          )}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {pages?.blocks.length ? (
          <LogOutput pages={pages} loadOlder={loadOlder} />
        ) : (
          <Empty className="h-full text-muted-foreground">
            {!error &&
              (pages ? (
                <EmptyTitle>{t('logs.emptyLog')}</EmptyTitle>
              ) : (
                <Icon name="spinner" aria-label={t('app.loading')} />
              ))}
          </Empty>
        )}
      </div>
      <MediaActions>
        <ButtonGroup className="w-full">
          <Button
            className="min-w-0 flex-1 bg-foreground/5 text-muted-foreground"
            variant="secondary"
            icon="folderOpen"
            label={t('logs.actions.openFolder')}
            onClick={() => void runAction('folder')}
          />
          <Button
            className="min-w-0 flex-1 bg-foreground/5 text-muted-foreground"
            variant="secondary"
            icon={feedback === 'copied' ? 'check' : feedback === 'copyFailed' ? 'warning' : 'copy'}
            label={feedback ? t(`logs.feedback.${feedback}`) : t('logs.actions.copyLogs')}
            disabled={!pages?.blocks.length}
            loading={copying}
            onClick={() => void runAction('copy')}
          />
        </ButtonGroup>
      </MediaActions>
    </section>
  );
}

export function Logs(): React.JSX.Element {
  const { t } = useTranslation();
  const target = useUiStore((state) => state.activeExportTarget);
  const queue = useQueueStore((state) => state.items);
  const progressById = useQueueStore((state) => state.progressById);
  const history = useHistoryStore((state) => state.entries);
  const preview = useVideoStore((state) => state.metadata);
  const track = useMediaOverview((state) => state.track);
  const fetchLog = useVideoStore((state) => state.activeFetchLog);
  const consumedPreviewId = useVideoStore((state) => state.consumedPreviewId);
  const pinned = resolvePinnedLog({
    target,
    queue,
    progressById,
    history,
    preview,
    track,
    fetchLog,
    consumedPreviewId
  });
  const [latest, setLatest] = useState<MediaLogSource | null>(null);
  const useLatest = pinned === undefined;
  useEffect(() => {
    if (!useLatest) return;
    let cancelled = false;
    void window.cosmo.logs.latest().then((result) => {
      if (!cancelled) setLatest(result.ok ? result.data : null);
    });
    return () => {
      cancelled = true;
    };
  }, [useLatest, queue, history]);

  const source = useLatest ? latest : pinned;
  if (source) return <LogViewer key={source.logPath} source={source} />;
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon name="logs" />
        </EmptyMedia>
        <EmptyTitle>{t('logs.empty')}</EmptyTitle>
        <EmptyDescription>{t('logs.emptyDetail')}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
