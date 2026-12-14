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
import type { ExportSettings as ExportSettingsValues } from '../../../../../shared/types';
import { useActiveExportSettings } from '@renderer/hooks/useActiveExportSettings';
import { useUiStore } from '@renderer/stores/uiStore';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/v2/ui/DropdownMenu';
import { Button } from '@renderer/components/v2/ui/Button';
import { normalizeExportSettings } from '../lib/exportSettings';

type ExportPreset = {
  id: string;
  label: string;
  description: string;
  settings: Omit<ExportSettingsValues, 'trimStartSeconds' | 'trimEndSeconds' | 'savePath'>;
};

const presetDefaults = {
  resolution: 'auto',
  videoCodec: 'auto',
  audioCodec: 'auto',
  videoBitrate: 'auto',
  audioBitrate: 'auto',
  frameRate: 'auto'
} as const;

const videoPresets: ExportPreset[] = [
  {
    id: 'everyday-video',
    label: 'Everyday Video',
    description: 'MP4 · Up to 1080p',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp4',
      resolution: 1080,
      videoCodec: 'h264',
      audioCodec: 'aac'
    }
  },
  {
    id: 'small-shareable',
    label: 'Small & Shareable',
    description: 'MP4 · Up to 720p / 30 fps',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp4',
      resolution: 720,
      videoCodec: 'h264',
      audioCodec: 'aac',
      videoBitrate: 4,
      audioBitrate: 128,
      frameRate: 30
    }
  },
  {
    id: 'big-screen',
    label: 'Big Screen',
    description: 'MP4 · Up to 4K',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp4',
      resolution: 2160,
      videoCodec: 'h264',
      audioCodec: 'aac'
    }
  },
  {
    id: 'ready-to-edit',
    label: 'Ready to Edit',
    description: 'MOV · ProRes · Larger files',
    settings: {
      ...presetDefaults,
      outputFormat: 'mov',
      videoCodec: 'prores',
      audioCodec: 'aac'
    }
  }
];

const audioPresets: ExportPreset[] = [
  {
    id: 'everyday-listening',
    label: 'Everyday Listening',
    description: 'MP3 · 256 kbps',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp3',
      audioBitrate: 256
    }
  },
  {
    id: 'high-quality-music',
    label: 'High Quality Music',
    description: 'MP3 · 320 kbps',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp3',
      audioBitrate: 320
    }
  },
  {
    id: 'voice-podcasts',
    label: 'Voice & Podcasts',
    description: 'MP3 · 128 kbps',
    settings: {
      ...presetDefaults,
      outputFormat: 'mp3',
      audioBitrate: 128
    }
  },
  {
    id: 'audio-editing',
    label: 'Audio for Editing',
    description: 'WAV · Uncompressed · Large files',
    settings: {
      ...presetDefaults,
      outputFormat: 'wav'
    }
  }
];

const tabs: MainContentTabItem[] = [
  {
    id: 'exportSettings',
    title: 'Export Settings',
    icon: 'adjustments',
    keepMounted: true,
    content: <ExportSettings />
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
  const { editable, metadata, exportSettings, updateExportSettings } = useActiveExportSettings();

  const applyPreset = (preset: ExportPreset): void => {
    if (!editable || !metadata) return;

    setActiveTab('exportSettings');
    void updateExportSettings(
      normalizeExportSettings({ ...exportSettings, ...preset.settings }, metadata)
    );
  };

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

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          icon="chevronDown"
                          aria-label="Export presets"
                          disabled={!editable}
                          className="absolute inset-e-2 top-1/2 -translate-y-1/2"
                          tooltip="Presets"
                        />
                      </DropdownMenuTrigger>

                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>Video</DropdownMenuLabel>
                          {videoPresets.map((preset) => (
                            <DropdownMenuItem
                              key={preset.id}
                              disabled={!editable}
                              className="flex-col items-start gap-0.5"
                              onSelect={() => applyPreset(preset)}
                            >
                              <span className="font-medium">{preset.label}</span>
                              <span className="text-xs text-muted-foreground">
                                {preset.description}
                              </span>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuGroup>
                        <DropdownMenuSeparator />
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>Audio</DropdownMenuLabel>
                          {audioPresets.map((preset) => (
                            <DropdownMenuItem
                              key={preset.id}
                              disabled={!editable}
                              className="flex-col items-start gap-0.5"
                              onSelect={() => applyPreset(preset)}
                            >
                              <span className="font-medium">{preset.label}</span>
                              <span className="text-xs text-muted-foreground">
                                {preset.description}
                              </span>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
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
