import { useTranslation } from 'react-i18next';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { openMediaTab, useMediaTab } from '@renderer/v2/mediaTabs';
import { History } from '../tabs/History';
import { Queue } from '../tabs/Queue';
import { Badge } from '../ui/Badge';
import { Icon } from '../ui/Icon';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/Tabs';

export function MediaSidebar(): React.JSX.Element {
  const { t } = useTranslation();
  const activeTab = useMediaTab();
  const historyCount = useHistoryStore((state) => state.totalCount);
  const queueCount = useQueueStore((state) => state.items.length);

  return (
    <Tabs
      value={activeTab ?? ''}
      onValueChange={(tab) => {
        if (tab === 'history' || tab === 'queue') openMediaTab(tab);
      }}
      className="@container size-full gap-0 overflow-hidden rounded-lg border bg-background/25"
    >
      <TabsList className="grid grid-cols-2">
        {(['history', 'queue'] as const).map((tab) => {
          const count = tab === 'history' ? historyCount : queueCount;
          return (
            <TabsTrigger
              key={tab}
              value={tab}
              aria-label={t(`${tab}.title`)}
              className="min-w-0 px-1.5"
            >
              <Icon
                name={tab === 'history' ? 'history' : 'list'}
                className="hidden @[300px]:block"
              />
              <span className="truncate">{t(`${tab}.title`)}</span>
              {count > 0 && (
                <Badge
                  label={String(count)}
                  variant="outline"
                  className="rounded-full bg-foreground/5 px-1.5 text-[11px] text-inherit tabular-nums"
                />
              )}
            </TabsTrigger>
          );
        })}
      </TabsList>
      <TabsContent value="history" className="min-h-0">
        <History />
      </TabsContent>
      <TabsContent value="queue" className="min-h-0">
        <Queue />
      </TabsContent>
    </Tabs>
  );
}
