import { useTranslation } from 'react-i18next';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { openMediaTab, useMediaOverview, useMediaTab } from '@renderer/v2/mediaTabs';
import { History } from '../tabs/History';
import { Queue } from '../tabs/Queue';
import { Badge } from '../ui/Badge';
import { Collapsible, CollapsibleContent } from '../ui/Collapsible';
import { Icon } from '../ui/Icon';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/Tabs';
import { MediaOverview } from './MediaOverview';

export function MediaSidebar(): React.JSX.Element {
  const { open, setOpen } = useMediaOverview();

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="relative size-full">
      <MediaTabs hiddenByOverview={open} />
      <CollapsibleContent
        id="media-overview"
        inert={!open}
        className="absolute inset-0 origin-bottom-left overflow-hidden rounded-lg border bg-background/50 text-sm duration-200 ease-out data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-90 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-90 motion-reduce:animate-none! rtl:origin-bottom-right"
      >
        <MediaOverview />
      </CollapsibleContent>
    </Collapsible>
  );
}

function MediaTabs({ hiddenByOverview }: { hiddenByOverview: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const activeTab = useMediaTab();
  const historyCount = useHistoryStore((state) => state.totalCount);
  const queueCount = useQueueStore((state) => state.items.length);

  return (
    <Tabs
      inert={hiddenByOverview}
      value={activeTab ?? ''}
      onValueChange={(tab) => {
        if (tab === 'history' || tab === 'queue') openMediaTab(tab);
      }}
      className="@container size-full gap-0 overflow-hidden rounded-lg border bg-background/50 inert:opacity-0 motion-safe:transition-opacity motion-safe:duration-150"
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
