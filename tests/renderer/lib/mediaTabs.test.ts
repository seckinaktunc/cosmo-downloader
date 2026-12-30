import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '@shared/defaults';
import { useUiStore } from '@renderer/stores/uiStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import {
  getContentAfterItemActivation,
  historyRows,
  openMediaItem,
  openMediaTab
} from '@renderer/lib/mediaTabs';

describe('getContentAfterItemActivation', () => {
  it('preserves logs content when queue or history rows are selected from Logs', () => {
    expect(getContentAfterItemActivation('logs')).toBe('logs');
  });

  it('opens export content for row selection from other content', () => {
    expect(getContentAfterItemActivation('preferences')).toBe('exportSettings');
    expect(getContentAfterItemActivation(null)).toBe('exportSettings');
  });
});

describe('media tabs', () => {
  const update = vi.fn(async () => undefined);
  beforeEach(() => {
    update.mockClear();
    useSettingsStore.setState({ settings: createDefaultSettings('/downloads'), update });
    useUiStore.setState({ activeExportTarget: { type: 'preview' } });
  });

  it('switches lists without replacing the current preview', () => {
    openMediaTab('queue');
    expect(update).toHaveBeenCalledWith({ lastMediaTab: 'queue' });
    expect(useUiStore.getState().activeExportTarget).toEqual({ type: 'preview' });
  });

  it('opens the corresponding export target and only saves a tab change when needed', () => {
    openMediaItem('history', 'older');
    expect(useUiStore.getState().activeExportTarget).toEqual({ type: 'history', entryId: 'older' });
    expect(update).not.toHaveBeenCalled();
    openMediaItem('queue', 'pending');
    expect(useUiStore.getState().activeExportTarget).toEqual({ type: 'queue', itemId: 'pending' });
    expect(update).toHaveBeenCalledWith({ lastMediaTab: 'queue' });
  });

  it('shows a selected search result above the loaded history page until its page loads', () => {
    const recent = { id: 'recent' };
    const older = { id: 'older' };
    const entries = [recent, older];
    expect(historyRows(entries, 1, older.id, new Set())).toEqual([older, recent]);
    expect(historyRows(entries, 1, recent.id, new Set([older.id]))).toEqual([older, recent]);
    expect(historyRows(entries, 1, recent.id, new Set())).toEqual([recent]);
    expect(historyRows(entries, 2, older.id, new Set())).toEqual([recent, older]);
  });
});
