import { shell, type Notification } from 'electron';
import { resolve } from 'node:path';

// Electron can collect a notification while the OS still displays it. Windows
// also sends "timedOut" when moving a banner into Notification Center.
const pending = new Set<Notification>();
const MAX_RETAINED = 64;

export function showCompletionNotification(notification: Notification, outputPath: string): void {
  const file = resolve(outputPath);
  const release = (): void => {
    pending.delete(notification);
  };
  notification.once('click', () => {
    release();
    shell.showItemInFolder(file);
  });
  notification.once('failed', release);
  notification.on('close', (event) => {
    if (event?.reason !== 'timedOut') release();
  });

  pending.add(notification);
  try {
    notification.show();
  } catch (error) {
    release();
    throw error;
  }
  // Some notification centers never report dismissal. Bound the live handles
  // without closing or replacing another download's visible notification.
  if (pending.size > MAX_RETAINED) {
    const oldest = pending.values().next().value;
    if (oldest) pending.delete(oldest);
  }
}
