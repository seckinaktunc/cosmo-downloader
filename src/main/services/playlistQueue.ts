import { randomUUID } from 'crypto';
import { dirname, join } from 'path';
import { mergeExportSettings } from '../../shared/defaults';
import { summarizePlaylist } from '../../shared/playlist';
import type { IpcResult, QueueAddPlaylistRequest, QueueItem } from '../../shared/types';
import { fail, ok } from '../utils/ipcResult';
import { formatFileName, downloadDirectory } from '../../shared/fileNaming';

/** Keep pending entries small. Stream lists are fetched only when an item starts. */
export function buildPlaylistItems(
  request: QueueAddPlaylistRequest,
  queue: QueueItem[]
): IpcResult<QueueItem[]> {
  const entries = request.metadata?.playlist?.entries;
  if (
    !Array.isArray(entries) ||
    !Array.isArray(request.indices) ||
    !request.indices.length ||
    request.indices.some(
      (index) => !Number.isInteger(index) || index < 0 || index >= entries.length
    )
  ) {
    return fail('VALIDATION_ERROR', 'Select valid playlist entries.');
  }

  const selected = summarizePlaylist(entries, queue, request.indices);
  const items: QueueItem[] = [];
  const timestamp = new Date().toISOString();
  const { metadata, settings } = request;
  const common = mergeExportSettings(request.exportSettings);
  const directory = common.savePath ? dirname(common.savePath) : downloadDirectory(settings);

  for (const { entry, duplicate, index } of selected.items) {
    if (duplicate && !request.includeDuplicates) continue;

    const media = {
      requestId: randomUUID(),
      playlistEntry: true,
      playlistTitle: metadata.title,
      playlistIndex: index + 1,
      url: entry.url,
      platform: metadata.platform,
      title: entry.title,
      thumbnail: entry.thumbnail,
      duration: entry.duration,
      uploader: entry.uploader,
      containers: [],
      videoCodecs: [],
      audioCodecs: [],
      fpsOptions: [],
      formats: []
    };
    const stem = formatFileName(settings.fileNameTemplate ?? '{title}', media, common);
    const savePath = join(directory, `${stem}.${common.outputFormat}`);
    items.push({
      id: randomUUID(),
      playlistRequestId: metadata.requestId,
      metadata: media,
      exportSettings: { ...common, trimStartSeconds: 0, trimEndSeconds: undefined, savePath },
      requestedOutputPath: savePath,
      settings,
      status: 'pending',
      createdAt: timestamp,
      updatedAt: timestamp
    });
  }

  return ok(items);
}
