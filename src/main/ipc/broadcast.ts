import { webContents } from 'electron';

// A renderer can close between the lifetime check and IPC serialization.
// Delivery failures must not abort the operation or skip other recipients.
export function broadcast(channel: string, payload: unknown): void {
  for (const contents of webContents.getAllWebContents()) {
    try {
      if (!contents.isDestroyed()) contents.send(channel, payload);
    } catch {
      // A replacement window reloads the current state on attachment.
    }
  }
}
