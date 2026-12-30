import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { requestRules } from '@main/ipc/requestValidation';
import { parseMetadata } from '@main/services/videoMetadataService';
import { HistoryService } from '@main/services/historyService';
import { QueueService } from '@main/services/queueService';
import type { DownloadService } from '@main/services/downloadService';
import { createDefaultSettings, DEFAULT_EXPORT_SETTINGS } from '@shared/defaults';
import { IPC_CHANNELS } from '@shared/ipc';
import type { VideoMetadata } from '@shared/types';

vi.mock('electron', () => ({ app: {}, webContents: { getAllWebContents: () => [] } }));

const url = 'https://example.invalid/media';
const allowed = {
  Accept: 'image/png',
  'accept-language': 'tr',
  'User-Agent': 'Test',
  Origin: 'https://example.invalid',
  Referer: url
};
const untrusted = {
  ...allowed,
  CoOkIe: 'private-fixture',
  Authorization: 'private-fixture',
  'x-test': 'private-fixture'
};

function parse(headers: Record<string, unknown>): VideoMetadata {
  return parseMetadata('sample', url, {
    title: 'Fixture',
    formats: [
      {
        protocol: 'mhtml',
        width: 128,
        height: 72,
        rows: 1,
        columns: 2,
        fps: 0.25,
        fragments: [{ url: 'https://example.invalid/storyboard.jpg', duration: 8 }],
        http_headers: headers
      }
    ]
  });
}

it('keeps permitted preview fields while discarding invalid values before IPC', () => {
  expect(parse(untrusted).scrubPreview?.headers).toEqual(allowed);
  for (const invalid of ['x\r\ny', 'x\0y', ' ', 'x'.repeat(8193), null, 0]) {
    expect(parse({ Accept: invalid }).scrubPreview?.headers).toBeUndefined();
  }
});

it('applies the same header policy to IPC preview, queue and history requests', () => {
  const metadata = parse(allowed);
  const settings = createDefaultSettings(resolve('sample-downloads'));
  for (const headers of [allowed, untrusted]) {
    const valid = headers === allowed;
    const request = {
      metadata: { ...metadata, scrubPreview: { ...metadata.scrubPreview, headers } },
      settings,
      exportSettings: DEFAULT_EXPORT_SETTINGS
    };
    expect(requestRules[IPC_CHANNELS.queue.add](request)).toBe(valid);
    expect(requestRules[IPC_CHANNELS.history.recordFetch]({ ...request, status: 'fetched' })).toBe(
      valid
    );
    expect(requestRules[IPC_CHANNELS.video.fetchScrubPreviewFragment]({ url, headers })).toBe(
      valid
    );
  }
});

it('rewrites only unsafe storyboard fields when restoring legacy queue and history records', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cosmo-preview-headers-'));
  try {
    const historyFile = join(directory, 'history.json');
    const queueFile = join(directory, 'queue.json');
    const metadata = parse(allowed);
    const entry = {
      id: 'sample',
      metadata: { ...metadata, scrubPreview: { ...metadata.scrubPreview, headers: untrusted } },
      settings: createDefaultSettings(directory),
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    writeFileSync(historyFile, JSON.stringify([{ ...entry, status: 'fetched' }]));
    writeFileSync(queueFile, JSON.stringify([{ ...entry, status: 'pending' }]));
    for (let attempt = 0; attempt < 2; attempt++) {
      const history = new HistoryService(historyFile);
      const queue = new QueueService({} as DownloadService, history, queueFile);
      const restored = [history.get()[0], queue.getSnapshot().items[0]];
      await Promise.all([history.dispose(), queue.dispose()]);
      for (const row of restored) {
        expect(row.metadata.scrubPreview).toEqual(metadata.scrubPreview);
      }
      for (const file of [historyFile, queueFile]) {
        const raw = readFileSync(file, 'utf8');
        expect(raw).not.toContain('private-fixture');
        expect(JSON.parse(raw)).toMatchObject([
          { id: 'sample', metadata: { scrubPreview: metadata.scrubPreview } }
        ]);
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
