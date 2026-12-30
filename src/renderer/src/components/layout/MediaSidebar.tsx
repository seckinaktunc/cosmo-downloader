import { useTranslation } from 'react-i18next';
import { useEffect } from 'react';
import { useActiveExportSettings } from '@renderer/hooks/useActiveExportSettings';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { openMediaTab, useMediaOverview, useMediaTab } from '@renderer/lib/mediaTabs';
import { History } from '../tabs/History';
import { Queue } from '../tabs/Queue';
import { Badge } from '../ui/Badge';
import { Collapsible, CollapsibleContent } from '../ui/Collapsible';
import { Icon } from '../ui/Icon';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/Tabs';
import { MediaOverview } from './MediaOverview';

export function MediaSidebar(): React.JSX.Element {
  const open = useMediaOverview((state) => state.open);
  const setOpen = useMediaOverview((state) => state.setOpen);
  const { metadata, target } = useActiveExportSettings();
  const playlist = metadata?.playlist ? metadata.requestId : undefined;
  const source = target?.type === 'history' ? target.entryId : target?.type;

  useEffect(() => {
    if (!playlist) return;
    const settings = useSettingsStore.getState();
    if (settings.settings?.compactMode) void settings.update({ compactMode: false });
    setOpen(true);
  }, [playlist, source, setOpen]);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="relative size-full">
      <MediaTabs hiddenByOverview={open} />
      <CollapsibleContent
        id="media-overview"
        inert={!open}
        className="absolute inset-0 origin-bottom-left overflow-hidden rounded-lg border bg-background/50 text-sm rtl:origin-bottom-right motion-safe:duration-200 motion-safe:ease-out motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-open:zoom-in-90 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0 motion-safe:data-closed:zoom-out-90"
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
      className="@container size-full gap-0 overflow-hidden rounded-lg border bg-background/50 inert:border-transparent inert:bg-transparent motion-safe:transition-colors"
    >
      <TabsList className="grid grid-cols-2 inert:opacity-0 motion-safe:transition-opacity">
        {(['queue', 'history'] as const).map((tab) => {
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
                  label={count > 99 ? '99+' : String(count)}
                  variant="outline"
                  className="rounded-full bg-foreground/5 px-1.5 text-[11px] text-inherit tabular-nums"
                />
              )}
            </TabsTrigger>
          );
        })}
      </TabsList>
      <TabsContent value="queue" className="min-h-0">
        <Queue />
      </TabsContent>
      <TabsContent value="history" className="min-h-0">
        <History />
      </TabsContent>
    </Tabs>
  );
}
