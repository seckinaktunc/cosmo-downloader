import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import type { DownloadHistoryEntry } from '@shared/types';
import '@renderer/i18n';
import { MediaSidebar } from '@renderer/components/v2/layout/MediaSidebar';
import { Logs } from '@renderer/components/v2/tabs/Logs';
import { Preferences } from '@renderer/components/v2/tabs/Preferences';
import { MediaCard } from '@renderer/components/v2/ui/MediaCard';
import { MediaList, MediaRow } from '@renderer/components/v2/ui/MediaList';
import { Progress } from '@renderer/components/v2/ui/Progress';
import { TooltipProvider } from '@renderer/components/v2/ui/Tooltip';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useUpdateStore } from '@renderer/stores/updateStore';

const settings = createDefaultSettings('/downloads');

// Zustand's server snapshot otherwise ignores state set during each test.
function currentSnapshot<T>(store: {
  getState: () => T;
}): (select?: (state: T) => unknown) => unknown {
  return Object.assign(
    (select?: (state: T) => unknown) => (select ? select(store.getState()) : store.getState()),
    store
  );
}

vi.mock('@renderer/stores/queueStore', async (importOriginal) => {
  const { useQueueStore } = await importOriginal<typeof import('@renderer/stores/queueStore')>();
  return { useQueueStore: currentSnapshot(useQueueStore) };
});
vi.mock('@renderer/stores/historyStore', async (importOriginal) => {
  const { useHistoryStore } =
    await importOriginal<typeof import('@renderer/stores/historyStore')>();
  return { useHistoryStore: currentSnapshot(useHistoryStore) };
});
vi.mock('@renderer/stores/updateStore', async (importOriginal) => {
  const { useUpdateStore } = await importOriginal<typeof import('@renderer/stores/updateStore')>();
  return { useUpdateStore: currentSnapshot(useUpdateStore) };
});
vi.mock('@renderer/stores/settingsStore', async (importOriginal) => {
  const { useSettingsStore } =
    await importOriginal<typeof import('@renderer/stores/settingsStore')>();
  return {
    useSettingsStore: (select: (state: ReturnType<typeof useSettingsStore.getState>) => unknown) =>
      select({ ...useSettingsStore.getInitialState(), settings })
  };
});

const entry: DownloadHistoryEntry = {
  id: 'test',
  status: 'fetched',
  createdAt: '2026-12-12T14:00:00Z',
  updatedAt: '2026-12-12T14:00:00Z',
  settings,
  exportSettings: DEFAULT_EXPORT_SETTINGS,
  metadata: {
    requestId: 'test',
    title: 'Test video',
    url: 'https://example.org/video',
    thumbnail: 'https://example.org/image.jpg',
    containers: [],
    videoCodecs: [],
    audioCodecs: [],
    fpsOptions: [],
    formats: []
  }
};

function render(children: React.ReactNode): string {
  return renderToStaticMarkup(<TooltipProvider>{children}</TooltipProvider>);
}

describe('V2 media and settings tabs', () => {
  it('orders Queue before History while keeping History selected on first launch', () => {
    const html = render(<MediaSidebar />);
    const tabs = html.match(/<button[^>]*role="tab"[^>]*>/g);
    expect(tabs).toHaveLength(2);
    expect(tabs?.[0]).toContain('aria-label="Queue"');
    expect(tabs?.[1]).toContain('aria-label="History"');
    expect(tabs?.[1]).toContain('aria-selected="true"');
  });

  it.each([
    [0, 0, []],
    [99, 100, ['99', '99+']],
    [100, 99, ['99+', '99']],
    [150, 500, ['99+', '99+']]
  ] as const)(
    'caps only the sidebar badges for %i queued and %i history items',
    (queue, history, expected) => {
      const previousQueue = useQueueStore.getState();
      const previousHistory = useHistoryStore.getState();
      try {
        useQueueStore.setState({
          items: Array.from({ length: queue }, (_, index) => ({
            ...entry,
            id: String(index),
            status: 'pending' as const
          }))
        });
        useHistoryStore.setState({ totalCount: history });
        const tabs = render(<MediaSidebar />).split('data-slot="tabs-content"')[0];
        const badges = [...tabs.matchAll(/data-slot="badge"[^>]*>([^<]*)</g)].map(
          (match) => match[1]
        );
        expect(badges).toEqual(expected);
        expect(useQueueStore.getState().items).toHaveLength(queue);
        expect(useHistoryStore.getState().totalCount).toBe(history);
      } finally {
        useQueueStore.setState(previousQueue, true);
        useHistoryStore.setState(previousHistory, true);
      }
    }
  );

  it('keeps item actions alongside the three thumbnail actions when an image exists', () => {
    const html = render(
      <MediaCard item={entry}>
        <button>Requeue</button>
      </MediaCard>
    );
    expect(html).toContain('Requeue');
    expect(html).toContain('aria-label="Download thumbnail"');
    expect(html).toContain('aria-label="Copy image"');
    expect(html).toContain('aria-label="Open thumbnail in browser"');
    const noImage = { ...entry, metadata: { ...entry.metadata, thumbnail: undefined } };
    expect(render(<MediaCard item={noImage} />)).not.toContain('aria-label="Copy image"');
  });

  it.each([
    ['fetched', 'Estimated size', 'Fetched at'],
    ['fetch_failed', 'Estimated size', 'Fetch attempted at'],
    ['completed', 'File size', 'Downloaded at']
  ] as const)('labels the %s card icons while keeping the values visible', (status, size, date) => {
    const html = render(<MediaCard item={{ ...entry, status }} />);
    for (const label of ['Format', size, date]) {
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).not.toContain(`>${label}<`);
    }
    expect(html.match(/<dt[^>]*><svg/g)).toHaveLength(3);
    expect(html).toContain(entry.exportSettings.outputFormat.toUpperCase());
    expect(html).toContain('<time');
  });

  it.each([
    ['history', 'completed', 'Completed', 'check'],
    ['queue', 'pending', 'Pending', 'clock'],
    ['queue', 'active', 'Active 50%', 'download']
  ] as const)(
    'keeps the %s %s status inside the row selection target',
    (tab, status, label, icon) => {
      const html = render(
        <MediaRow
          item={{ ...entry, status }}
          selection={{ tab, selectedIds: new Set(), activate: vi.fn(), clear: vi.fn() }}
          status={label}
          running={status === 'active'}
          onRemove={vi.fn()}
        />
      );
      const button = html.match(/<button[^>]*aria-current=[^>]*>.*?<\/button>/)?.[0];
      expect(button).toContain('data-slot="media-status"');
      expect(button).toContain(`aria-label="${label}"`);
      expect(button).toContain(`tabler-icon-${icon}`);
    }
  );

  it('keeps the history confirmation trigger outside the scrolling list', () => {
    const html = render(
      <MediaList
        empty={false}
        selection={{ tab: 'history', selectedIds: new Set(), activate: vi.fn(), clear: vi.fn() }}
        onClear={vi.fn()}
        onDelete={vi.fn()}
      >
        <div role="listitem">Media</div>
      </MediaList>
    );
    expect(html).toMatch(/Media<\/div><\/div><footer data-slot="media-actions"/);
    expect(html).toContain('aria-haspopup="dialog"');
  });

  it('clips the shimmer inside the progress indicator, including at zero percent', () => {
    for (const value of [0, 37]) {
      const html = render(<Progress value={value} shimmer />);
      expect(html).toMatch(
        /data-slot="progress-indicator"[^>]*overflow-hidden[^>]*><span[^>]*shimmer/
      );
      expect(html).toContain(`width:${value}%`);
    }
    expect(render(<Progress value={37} />)).not.toContain('shimmer');
  });

  it('keeps all nine preference sections in order below the update header', () => {
    const html = render(<Preferences />);
    const sections = [
      'General',
      'Appearance',
      'Downloads',
      'Queue',
      'Notifications',
      'Search &amp; clipboard',
      'History &amp; privacy',
      'Updates &amp; components',
      'Advanced'
    ];
    const heading = html.indexOf('Check for updates');
    expect(heading).toBeGreaterThan(-1);
    const trees = html.split('data-slot="preference-tree"');
    expect(trees).toHaveLength(sections.length + 1);
    sections.forEach((name, i) => expect(trees[i]).toContain(`>${name}<`));
    expect(html.indexOf('>General<')).toBeGreaterThan(heading);
    expect(html).toContain('id="interface-language"');
    expect(html).toContain('id="cookies-browser"');
    expect(html).toContain('id="fileNameTemplate"');
    expect(html).toContain('id="defaultExportPreset"');
    expect(html).toContain('id="autoUpdateEngine"');
    expect(html).toContain('id="gpuVideoEncoding"');
    expect(html).toContain('Reset preferences');
    expect(html).not.toContain('Transfer preferences');
    expect(html).not.toMatch(/>(Import|Export)</);
  });

  it('uses the configured limits and step sizes in download and storage settings', () => {
    const inputs = render(<Preferences />).match(/<input[^>]*>/g) ?? [];
    for (const [name, min, max, step, value] of [
      ['speedLimitMbps', 0, 10000, 0.1, 0],
      ['simultaneousDownloads', 1, 5, 1, 1],
      ['retryFailedDownloads', 0, 5, 1, 3],
      ['maxRecentSearches', 1, 100, 1, 10],
      ['historyLimitItems', 1, 5000, 1, 500],
      ['cacheLimitMb', 1, 500, 1, 50]
    ] as const) {
      const input = inputs.find((item) => item.includes(`id="${name}"`));
      expect(input).toContain(`min="${min}"`);
      expect(input).toContain(`max="${max}"`);
      expect(input).toContain(`step="${step}"`);
      expect(input).toContain(`value="${value}"`);
    }
  });

  it.each([
    ['available', 'current', 'current', 'Update now'],
    ['not_available', 'available', 'current', 'Update now'],
    ['not_available', 'current', 'available', 'Update now'],
    ['not_available', 'current', 'current', 'Check for updates'],
    ['checking', 'available', 'current', 'Check for updates'],
    ['downloaded', 'updated', 'current', 'Restart now']
  ] as const)(
    'selects the header action for app %s, engine %s and Deno %s',
    (app, engine, deno, action) => {
      const before = useUpdateStore.getState();
      try {
        useUpdateStore.setState({
          state: { status: app, updateInfo: { version: '1.2.3' } },
          engine: {
            status: engine,
            currentVersion: '2026.10.26',
            components: [{ name: 'Deno', currentVersion: '2.9.8', status: deno }]
          }
        });
        const html = render(<Preferences />).split('</header>')[0];
        expect(html.match(/<button\b/g)).toHaveLength(1);
        expect(html).toContain(action);
      } finally {
        useUpdateStore.setState(before, true);
      }
    }
  );

  it('keeps one update summary and a single install action alongside the release link in development', () => {
    const before = useUpdateStore.getState();
    try {
      useUpdateStore.setState({
        state: { status: 'available', updateInfo: { version: '1.2.3' } },
        engine: {
          status: 'available',
          currentVersion: '2026.10.26',
          latestVersion: '2026.12.12',
          components: [
            { name: 'Deno', currentVersion: '2.9.8', latestVersion: '2.9.10', status: 'available' },
            { name: 'FFmpeg', currentVersion: '9.1', status: 'error' }
          ]
        }
      });
      const html = render(<Preferences />).split('</header>')[0];
      for (const label of ['View release', 'Update now']) {
        expect(html).toContain(label);
      }
      expect(html).not.toContain('Check for updates');
      expect(html).toContain(
        'Updates are available for Cosmo Downloader (v1.2.3), yt-dlp, and Deno.'
      );
      expect(html.match(/role="status"/g)).toHaveLength(1);
      expect(html).toContain('tabler-icon-alert-triangle');
      expect(html).not.toContain('>Download<');
      expect(html).not.toContain('2026.12.12');
      expect(html).not.toContain('Deno 2.9.8 → 2.9.10');
      expect(html).not.toContain('FFmpeg 9.1');
    } finally {
      useUpdateStore.setState(before, true);
    }
  });

  it('offers Light, Dark and System with Dark selected by default', () => {
    const html = render(<Preferences />);
    const radios = html.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
    expect(html).toContain('aria-label="Theme"');
    for (const theme of ['light', 'dark', 'system']) {
      const radio = radios.find((button) => button.includes(`id="theme-${theme}"`));
      expect(radio).toContain(`aria-checked="${theme === 'dark'}"`);
    }
  });

  it('uses icon-only dialog triggers to clear recent searches, history and cache', () => {
    const html = render(<Preferences />);
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    for (const label of ['Clear recent searches', 'Clear history', 'Clear cache']) {
      const trigger = buttons.find((button) => button.includes(`aria-label="${label}"`));
      expect(trigger).toContain('aria-haspopup="dialog"');
      expect(trigger).toContain('aria-expanded="false"');
      expect(trigger).toContain('disabled=""');
      expect(html).not.toContain(`>${label}<`);
    }
  });

  it('enables completed and failed notifications and all history categories on first launch', () => {
    const html = render(<Preferences />);
    const notifications = html
      .split('aria-label="Notify when"')[1]
      .split('data-slot="preference-row"')[0];
    const events = notifications.match(/<button[^>]*role="checkbox"[^>]*>/g);
    expect(events?.map((button) => button.includes('aria-checked="true"'))).toEqual([
      true,
      true,
      false
    ]);
    const history = html
      .split('aria-label="Show in history"')[1]
      .split('data-slot="preference-row"')[0];
    const checks = history.match(/<button[^>]*role="checkbox"[^>]*>/g);
    expect(checks).toHaveLength(4);
    expect(checks?.every((button) => button.includes('aria-checked="true"'))).toBe(true);
    for (const category of ['Downloaded', 'Fetched', 'Failed', 'Cancelled']) {
      expect(history).toContain(category);
    }
  });

  it('shows the log empty state before any download or fetch has a log', () => {
    const html = render(<Logs />);
    expect(html).toContain('No logs');
    expect(html).not.toContain('Copy Logs');
  });
});
