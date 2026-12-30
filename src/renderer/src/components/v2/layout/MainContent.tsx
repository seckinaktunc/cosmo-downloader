import { ExportSettings } from '@renderer/components/v2/tabs/ExportSettings';
import { Logs } from '@renderer/components/v2/tabs/Logs';
import { Preferences } from '@renderer/components/v2/tabs/Preferences';
import { Icon, type IconName } from '@renderer/components/v2/ui/Icon';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup
} from '@renderer/components/v2/ui/Resizable';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@renderer/components/v2/ui/Tabs';
import { useTranslation } from 'react-i18next';
import { useUiStore, type Content } from '@renderer/stores/uiStore';
import { ExportPresetMenu } from './ExportPresetMenu';
import { MediaSidebar } from './MediaSidebar';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/Tooltip';

const exportTooltipDelay = 250;

const tabs: MainContentTabItem[] = [
  {
    id: 'exportSettings',
    icon: 'adjustments',
    keepMounted: true,
    content: (
      <TooltipProvider delayDuration={exportTooltipDelay} skipDelayDuration={0}>
        <div className="h-full overflow-y-auto [scrollbar-width:none]">
          <ExportSettings />
        </div>
      </TooltipProvider>
    )
  },
  { id: 'preferences', icon: 'settings', content: <Preferences /> },
  { id: 'logs', icon: 'logs', content: <Logs /> }
];

type MainContentTabItem = {
  id: NonNullable<Content>;
  icon: IconName;
  content: React.ReactNode;
  keepMounted?: boolean;
};

export default function MainContent(): React.JSX.Element {
  const { t } = useTranslation();
  const activeTab = useUiStore((state) => state.activeContent) ?? 'exportSettings';
  const setActiveTab = useUiStore((state) => state.setActiveContent);

  return (
    <main className="px-2 h-full">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel defaultSize="30%" minSize="25%">
          <MediaSidebar />
        </ResizablePanel>
        <ResizableHandle className="my-2 mx-0.5" />
        <ResizablePanel defaultSize="70%" minSize="50%">
          <Tabs
            value={activeTab}
            onValueChange={(value) => {
              if (value === 'exportSettings' || value === 'preferences' || value === 'logs')
                setActiveTab(value);
            }}
            className="size-full gap-0 bg-background/50 rounded-lg border overflow-hidden"
          >
            <TabsList className="grid shrink-0 grid-cols-[1fr_1fr_auto]">
              {tabs.map((tab) => {
                const title = t(`${tab.id}.title`);
                const trigger = (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    aria-label={title}
                    className={tab.id === 'exportSettings' ? 'w-full' : undefined}
                  >
                    <Icon name={tab.icon} />
                    {tab.id !== 'logs' && <span>{title}</span>}
                  </TabsTrigger>
                );

                if (tab.id === 'logs') {
                  return (
                    <Tooltip key={tab.id}>
                      <TooltipTrigger asChild>
                        <span className="inline-flex h-full">{trigger}</span>
                      </TooltipTrigger>
                      <TooltipContent>{title}</TooltipContent>
                    </Tooltip>
                  );
                }
                if (tab.id !== 'exportSettings') return trigger;

                return (
                  <div key={tab.id} className="relative h-full min-w-0">
                    {trigger}
                    <TooltipProvider delayDuration={exportTooltipDelay} skipDelayDuration={0}>
                      <ExportPresetMenu />
                    </TooltipProvider>
                  </div>
                );
              })}
            </TabsList>
            {tabs.map((tab) => (
              <TabsContent
                key={tab.id}
                value={tab.id}
                forceMount={tab.keepMounted ? true : undefined}
                className="min-h-0 min-w-0 overflow-hidden data-[state=inactive]:hidden"
              >
                {tab.content}
              </TabsContent>
            ))}
          </Tabs>
        </ResizablePanel>
      </ResizablePanelGroup>
    </main>
  );
}
