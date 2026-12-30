import { describe, expect, it } from 'vitest';
import { updateSummary } from '@renderer/components/v2/lib/updateSummary';
import i18n from '@renderer/i18n';
import type { EngineUpdateState } from '@shared/engineUpdate';
import type { AppEnvironment, UpdateState } from '@shared/types';

const environment: AppEnvironment = {
  name: 'Cosmo Downloader',
  version: '1.0.0',
  isPackaged: true,
  platform: 'win32',
  hardwareAccelerationAvailable: true
};
const currentApp: UpdateState = { status: 'not_available' };
const newerApp: UpdateState = { status: 'available', updateInfo: { version: '1.2.0' } };
const current: EngineUpdateState = {
  status: 'current',
  currentVersion: '2026.12.12',
  components: [
    { name: 'Deno', currentVersion: '2.9.8', status: 'current' },
    { name: 'FFmpeg', currentVersion: '9.1', status: 'current' }
  ]
};
const newer: EngineUpdateState = {
  status: 'available',
  currentVersion: '2026.10.26',
  latestVersion: '2026.12.12',
  components: [
    { name: 'Deno', currentVersion: '2.9.8', latestVersion: '2.9.10', status: 'available' },
    { name: 'FFmpeg', currentVersion: '9.1', status: 'current' }
  ]
};

describe('V2 update summary', () => {
  it('keeps current versions and statuses in the detail list', () => {
    const summary = updateSummary(currentApp, current, environment, i18n);
    expect(summary.message).toBe('Everything is up to date.');
    expect(summary.failed).toBe(false);
    expect(summary.details.map((entry) => entry.version)).toEqual([
      'v1.0.0',
      '2026.12.12',
      '2.9.8',
      '9.1'
    ]);
    expect(summary.details.every((entry) => entry.status === 'Up to date')).toBe(true);
    expect(
      updateSummary(currentApp, { ...current, status: 'updated' }, environment, i18n).details[1]
        .status
    ).toBe('Updated');
  });
  it('names only available updates, showing a version only for the app', () => {
    expect(updateSummary(newerApp, current, environment, i18n).message).toBe(
      'Cosmo Downloader v1.2.0 is available.'
    );
    expect(
      updateSummary(
        currentApp,
        { ...current, status: 'available', latestVersion: '2026.12.13' },
        environment,
        i18n
      ).message
    ).toBe('An update is available for yt-dlp.');
    expect(updateSummary(currentApp, newer, environment, i18n).message).toBe(
      'Updates are available for yt-dlp and Deno.'
    );
    const all = updateSummary(newerApp, newer, environment, i18n);
    expect(all.message).toBe(
      'Updates are available for Cosmo Downloader (v1.2.0), yt-dlp, and Deno.'
    );
    expect(all.details.map((row) => row.version)).toEqual([
      'v1.0.0 → v1.2.0',
      '2026.10.26 → 2026.12.12',
      '2.9.8 → 2.9.10',
      '9.1'
    ]);
  });
  it('localizes the list conjunction and summary', () => {
    const tr = i18n.cloneInstance({ lng: 'tr_TR' });
    const zh = i18n.cloneInstance({ lng: 'zh_CN' });
    expect(updateSummary(currentApp, newer, environment, tr).message).toBe(
      'yt-dlp ve Deno için yeni güncellemeler var.'
    );
    expect(updateSummary(currentApp, newer, environment, zh).message).toBe(
      'yt-dlp和Deno 有新版本可用。'
    );
  });
  it('preserves partial results and errors without claiming all tools are current', () => {
    const failure: EngineUpdateState = {
      ...current,
      components: [{ name: 'FFmpeg', currentVersion: '9.1', status: 'error' }]
    };
    const partial = updateSummary(currentApp, failure, environment, i18n);
    expect(partial.message).toBe('Some updates couldn’t be checked.');
    expect(partial.details[2]).toMatchObject({
      failed: true,
      status: 'Couldn’t check for FFmpeg updates.'
    });
    expect(updateSummary(newerApp, failure, environment, i18n)).toMatchObject({
      message: 'Cosmo Downloader v1.2.0 is available.',
      failed: true
    });
    const broken = updateSummary(
      { status: 'error', error: 'App unavailable' },
      { status: 'error', error: 'Engine unavailable', currentVersion: '1' },
      environment,
      i18n
    );
    expect(broken.message).toBe('Couldn’t check for updates.');
    expect(broken.details.map((row) => row.status)).toEqual([
      'App unavailable',
      'Engine unavailable'
    ]);
  });
  it('keeps app progress and restart instructions visible', () => {
    expect(
      updateSummary(
        { status: 'downloading', progress: { percent: 42.4 } },
        current,
        environment,
        i18n
      ).message
    ).toBe('Downloading update 42%');
    expect(updateSummary({ status: 'downloaded' }, current, environment, i18n).message).toBe(
      'Update downloaded. Restart when ready.'
    );
  });
});
