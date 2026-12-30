import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@renderer/i18n';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import AppHeader from '@renderer/components/v2/layout/AppHeader';
import BottomBar from '@renderer/components/v2/layout/BottomBar';
import { CompactExportControls } from '@renderer/components/v2/layout/CompactExportControls';
import { ExportPresetMenu } from '@renderer/components/v2/layout/ExportPresetMenu';
import { LocationSelector } from '@renderer/components/v2/ui/LocationSelector';
import { TooltipProvider } from '@renderer/components/v2/ui/Tooltip';
import { useActiveExportSettings } from '@renderer/hooks/useActiveExportSettings';
import { useSummaryMedia } from '@renderer/v2/useSummaryMedia';

vi.mock('@renderer/hooks/useActiveExportSettings', () => ({ useActiveExportSettings: vi.fn() }));
vi.mock('@renderer/v2/useSummaryMedia', () => ({ useSummaryMedia: vi.fn() }));
vi.mock('@renderer/stores/settingsStore', async (original) => {
  const { useSettingsStore } = await original<typeof import('@renderer/stores/settingsStore')>();
  return {
    useSettingsStore: (select: (state: ReturnType<typeof useSettingsStore.getState>) => unknown) =>
      select({
        ...useSettingsStore.getInitialState(),
        settings: { ...createDefaultSettings('/downloads'), compactMode: true }
      })
  };
});
vi.mock('@renderer/stores/uiStore', () => ({
  useUiStore: (select: (state: unknown) => unknown) =>
    select({ exportPreferences: { presets: [] } })
}));

const metadata = {
  requestId: 'preview',
  url: 'https://example.com/video',
  title: 'Video',
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  fpsOptions: [],
  formats: []
};
const preview: ReturnType<typeof useActiveExportSettings> = {
  metadata,
  target: { type: 'preview' },
  exportSettings: {
    ...DEFAULT_EXPORT_SETTINGS,
    resolution: 1440,
    savePath: 'C:\\Users\\Test\\Downloads\\Video.mp4'
  },
  editable: true,
  readOnly: false,
  locationDisplayMode: 'effective',
  updateExportSettings: vi.fn()
};

function render(children: React.ReactNode = <CompactExportControls />): string {
  return renderToStaticMarkup(<TooltipProvider>{children}</TooltipProvider>);
}

describe('compact export controls', () => {
  beforeEach(() => {
    vi.mocked(useSummaryMedia).mockReturnValue({ source: 'preview', metadata });
    vi.mocked(useActiveExportSettings).mockReturnValue(preview);
  });

  it('keeps platform search in the header and all media controls in the compact bottom row', () => {
    vi.mocked(useSummaryMedia).mockReturnValue({
      source: 'preview',
      metadata: { ...metadata, thumbnail: 'https://example.com/cover.jpg', uploader: 'Channel' }
    });
    const header = render(<AppHeader />);
    expect(header).toContain('aria-pressed="true"');
    expect(header).toContain('role="combobox"');
    expect(header).toContain('Search platform');
    expect(header).not.toContain('window-drag-handle');
    expect(header).not.toContain('data-slot="thumbnail"');
    expect(header).not.toContain('Start download');
    const compact = render(<BottomBar compact />);
    expect(compact).toContain('>Channel<');
    expect(compact).toContain('role="group" aria-label="Export Settings"');
    for (const label of [
      'Download thumbnail',
      'Copy image',
      'Open thumbnail in browser',
      'Choose location',
      'Export presets'
    ]) {
      expect(compact).toContain(`aria-label="${label}"`);
    }
    expect(compact).toContain('Start download');
    expect(compact).toContain('data-slot="download-progress"');
    expect(compact).not.toContain('Add to queue');
    expect(compact).not.toContain('media-overview-toggle');
    const expanded = render(<BottomBar />);
    expect(expanded).toContain('media-overview-toggle');
    expect(expanded).not.toContain('role="group" aria-label="Export Settings"');
    expect(expanded).not.toContain('Choose location');
  });

  it('stacks the preset above the folder as two icon buttons with current value descriptions', () => {
    const html = render();
    expect(html.match(/<button\b/g)).toHaveLength(2);
    expect(html.match(/data-variant="outline"/g)).toHaveLength(2);
    const divider = html.indexOf('data-slot="separator"');
    expect(html.indexOf('aria-label="Export presets"')).toBeLessThan(divider);
    expect(divider).toBeLessThan(html.indexOf('aria-label="Choose location"'));
    expect(html).toContain('tabler-icon-video');
    expect(html).toContain('tabler-icon-folder');
    expect(html).not.toContain('tabler-icon-chevron-down');
    expect(html).not.toContain('>Downloads<');
    expect(html).not.toContain('Video.mp4');
    expect(html).toContain('aria-label="Choose location"');
    expect(html).toContain('aria-description="C:\\Users\\Test\\Downloads\\"');
    expect(html).toContain('aria-label="Export presets"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-description="MP4 · 1440p"');
    expect(html).not.toContain('>MP4 · 1440p<');
    expect(html).not.toContain('disabled=""');
  });

  it('keeps the file name field and icon-only trigger in the expanded layout', () => {
    const html = render(
      <>
        <LocationSelector />
        <ExportPresetMenu />
      </>
    );
    expect(html).toContain('value="Video"');
    expect(html).toContain('aria-label="Export presets"');
    expect(html).toContain('tabler-icon-chevron-down');
    expect(html).not.toContain('MP4 · 1440p');
  });

  it('uses the saved file location and offers to reveal a completed download', () => {
    vi.mocked(useActiveExportSettings).mockReturnValue({
      ...preview,
      downloadedPath: '/home/user/Finished/Video.mp4',
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      editable: false,
      readOnly: true
    });
    const html = render();
    expect(html).toContain('aria-description="/home/user/Finished/"');
    expect(html).toContain('aria-label="Open download folder"');
    expect(html).toContain('aria-description="MP4 · Auto"');
  });

  it('shows the active transfer’s folder and bitrate without editing a different selection', () => {
    vi.mocked(useSummaryMedia).mockReturnValue({
      source: 'queue',
      active: true,
      metadata,
      item: {
        metadata,
        id: 'active',
        status: 'active',
        settings: createDefaultSettings('/downloads'),
        createdAt: '',
        updatedAt: '',
        exportSettings: {
          ...DEFAULT_EXPORT_SETTINGS,
          outputFormat: 'mp3',
          audioBitrate: 320,
          savePath: '/home/user/Music/Song.mp3'
        }
      }
    });
    const html = render();
    expect(html).toContain('tabler-icon-music');
    expect(html).toContain('aria-description="/home/user/Music/"');
    expect(html).toContain('aria-description="MP3 · 320 kbps"');
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).not.toContain('tabler-icon-chevron-down');
  });
});
