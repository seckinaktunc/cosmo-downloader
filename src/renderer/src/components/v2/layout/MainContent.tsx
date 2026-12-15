import type { ContentTabItem } from '@renderer/components/features/ContentTab';
import { LogsPanel } from '@renderer/components/features/LogsPanel';
import { PreferencesPanel } from '@renderer/components/features/PreferencesPanel';
import { ExportSettings } from '@renderer/components/v2/tabs/ExportSettings';
import { Icon, type IconName } from '@renderer/components/v2/ui/Icon';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup
} from '@renderer/components/v2/ui/Resizable';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@renderer/components/v2/ui/Tabs';
import React from 'react';
import { useUiStore } from '@renderer/stores/uiStore';
import { ExportPresetMenu } from './ExportPresetMenu';
import { TooltipProvider } from '../ui/Tooltip';

const exportTooltipDelay = 250;

const tabs: MainContentTabItem[] = [
  {
    id: 'exportSettings',
    title: 'Export Settings',
    icon: 'adjustments',
    keepMounted: true,
    content: (
      <TooltipProvider delayDuration={exportTooltipDelay} skipDelayDuration={0}>
        <ExportSettings />
      </TooltipProvider>
    )
  },
  {
    id: 'preferences',
    title: 'Preferences',
    icon: 'settings',
    content: <PreferencesPanel />
  },
  { id: 'logs', icon: 'logs', content: <LogsPanel /> }
];

type MainContentTabItem = Omit<ContentTabItem, 'id' | 'icon'> & {
  id: NonNullable<ContentTabItem['id']>;
  icon?: IconName;
};

export default function MainContent(): React.JSX.Element {
  const activeTab = useUiStore((state) => state.activeContent) ?? 'exportSettings';
  const setActiveTab = useUiStore((state) => state.setActiveContent);

  return (
    <main className="px-2 h-full">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel
          defaultSize="30%"
          minSize="25%"
          className="bg-background/25 rounded-lg border"
        >
          <div className="flex h-full items-center justify-center p-6">
            <span className="font-semibold">Sidebar</span>
          </div>
        </ResizablePanel>
        <ResizableHandle className="my-2 mx-0.5" />
        <ResizablePanel defaultSize="70%" minSize="50%">
          <Tabs
            value={activeTab}
            onValueChange={(value) => {
              if (value === 'exportSettings' || value === 'preferences' || value === 'logs')
                setActiveTab(value);
            }}
            className="size-full gap-0 bg-background/25 rounded-lg border overflow-hidden"
          >
            <TabsList className="grid grid-cols-[1fr_1fr_auto]">
              {tabs.map((tab) => {
                const trigger = (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    aria-label={tab.title ?? tab.id}
                    className={tab.id === 'exportSettings' ? 'w-full' : undefined}
                  >
                    {tab.icon && <Icon name={tab.icon} />}
                    {tab.title && <span>{tab.title}</span>}
                  </TabsTrigger>
                );

                if (tab.id !== 'exportSettings') {
                  return trigger;
                }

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
                className="h-full min-h-0 overflow-y-auto data-[state=inactive]:hidden scroll-fade-y"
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
