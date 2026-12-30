import {
  app,
  clipboard,
  ClipboardItem,
  dialog,
  nativeImage,
  shell,
  type NativeImage
} from 'electron';
import { writeFile } from 'node:fs/promises';
import { fetchRemoteImage, validateRemoteImageUrl, type RemoteImage } from './remoteImage';
import type { IpcResult, ThumbnailRequest } from '../../shared/types';
import { createUniquePath } from './filename';
import { fail, ok } from '../utils/ipcResult';

async function fetchThumbnail(
  request: ThumbnailRequest,
  timeoutMs?: number
): Promise<RemoteImage | IpcResult<never>> {
  const url = validateRemoteImageUrl(request.url);
  if (!url) {
    return fail('VALIDATION_ERROR', 'Thumbnail URL must be HTTP or HTTPS.');
  }
  return fetchRemoteImage(url, undefined, timeoutMs);
}

export async function downloadThumbnail(
  request: ThumbnailRequest
): Promise<IpcResult<string | null>> {
  try {
    const fetched = await fetchThumbnail(request);
    if ('ok' in fetched) {
      return fetched;
    }

    const defaultPath = createUniquePath(
      app.getPath('downloads'),
      request.title ? `${request.title} thumbnail` : 'thumbnail',
      fetched.extension
    );
    const result = await dialog.showSaveDialog({
      title: 'Save thumbnail',
      defaultPath,
      filters: [{ name: fetched.extension.toUpperCase(), extensions: [fetched.extension] }]
    });

    if (result.canceled || !result.filePath) {
      return ok(null);
    }

    await writeFile(result.filePath, fetched.buffer);
    return ok(result.filePath);
  } catch (error) {
    return fail('PROCESS_FAILED', error instanceof Error ? error.message : String(error));
  }
}

export async function copyThumbnailImage(request: ThumbnailRequest): Promise<IpcResult<null>> {
  try {
    const fetched = await fetchThumbnail(request);
    if ('ok' in fetched) {
      return fetched;
    }

    const image = nativeImage.createFromBuffer(fetched.buffer);
    if (image.isEmpty()) {
      return fail('PROCESS_FAILED', 'Thumbnail image could not be decoded.');
    }

    const png = new Blob([Uint8Array.from(image.toPNG())], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return ok(null);
  } catch (error) {
    return fail('PROCESS_FAILED', error instanceof Error ? error.message : String(error));
  }
}

export async function fetchThumbnailImage(url: string | undefined): Promise<NativeImage | null> {
  if (!url) {
    return null;
  }

  try {
    const fetched = await fetchThumbnail({ url }, 2_500);
    if ('ok' in fetched) {
      return null;
    }

    const image = nativeImage.createFromBuffer(fetched.buffer);
    if (image.isEmpty()) return null;
    // A clickable notification can outlive the banner. Keep only an icon-sized
    // copy of large artwork and let the full resolution image go.
    const { width, height } = image.getSize();
    if (Math.max(width, height) <= 256) return image;
    return image.resize(width >= height ? { width: 256 } : { height: 256 });
  } catch {
    return null;
  }
}

export async function openThumbnailExternal(request: ThumbnailRequest): Promise<IpcResult<null>> {
  const url = validateRemoteImageUrl(request.url);
  if (!url) {
    return fail('VALIDATION_ERROR', 'Thumbnail URL must be HTTP or HTTPS.');
  }

  await shell.openExternal(url.toString());
  return ok(null);
}
