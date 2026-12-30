import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type { AppSettings, FetchMetadataResponse, IpcResult } from '../../shared/types';
import { fail, ok } from '../utils/ipcResult';
import { authorizedRole } from './rendererAccess';
import { requestRules } from './requestValidation';

type Channel = keyof typeof requestRules;

let stopping = false;
export function stopIpc(): void {
  stopping = true;
}

function rejected(channel: Channel, payload: unknown, invalid: boolean): unknown {
  const result = invalid
    ? fail('VALIDATION_ERROR', 'Invalid or unauthorized request.')
    : fail('UNKNOWN', 'The operation could not be completed.');
  if (channel !== IPC_CHANNELS.video.fetchMetadata) return result;
  const id = (payload as { requestId?: unknown } | null)?.requestId;
  return {
    requestId: typeof id === 'string' && id.length <= 256 ? id : '',
    source: 'fresh',
    result
  } satisfies FetchMetadataResponse;
}

export function handleIpc<T>(
  channel: Channel,
  handler: (event: IpcMainInvokeEvent, payload: T) => unknown
): void {
  ipcMain.handle(channel, async (event, payload: T, ...extra: unknown[]) => {
    try {
      const role = authorizedRole(event, channel);
      if (stopping || !role || extra.length || !requestRules[channel](payload)) {
        return rejected(channel, payload, true);
      }
      const response = await handler(event, payload);
      if (role === 'splash' && channel === IPC_CHANNELS.settings.get) {
        const settings = response as IpcResult<AppSettings>;
        return settings.ok ? ok({ interfaceLanguage: settings.data.interfaceLanguage }) : settings;
      }
      return response;
    } catch {
      // Electron otherwise serializes uncaught error messages, including local paths.
      return rejected(channel, payload, false);
    }
  });
}
