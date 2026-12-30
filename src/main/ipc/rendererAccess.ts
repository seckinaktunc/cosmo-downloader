import { shell, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';

type RendererRole = 'main' | 'splash';

const renderers = new WeakMap<WebContents, { role: RendererRole; document: URL }>();
const splashChannels = new Set<string>([
  IPC_CHANNELS.settings.get,
  IPC_CHANNELS.updates.getState,
  IPC_CHANNELS.updates.continueWithoutUpdate,
  IPC_CHANNELS.updates.openReleasePage
]);

export function isWebLink(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 65_536 ||
    !/^https?:\/\//i.test(value) ||
    /[\r\n\0\\]/.test(value)
  )
    return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function isExpectedDocument(value: string, expected: URL): boolean {
  try {
    const actual = new URL(value);
    actual.hash = '';
    return actual.href === expected.href;
  } catch {
    return false;
  }
}

export function authorizedRole(
  event: IpcMainInvokeEvent,
  channel: string
): RendererRole | undefined {
  const registration = renderers.get(event.sender);
  if (!registration || event.sender.isDestroyed()) return;
  const { role, document } = registration;
  if (role === 'splash' && !splashChannels.has(channel)) return;
  if (role === 'main' && channel === IPC_CHANNELS.updates.continueWithoutUpdate) return;

  // A registered window can be reused across navigations. Check the live document and frame too.
  const frame = event.senderFrame;
  if (!frame || frame.detached || frame !== event.sender.mainFrame) return;
  if (document.protocol !== 'file:' && frame.origin !== document.origin) return;
  if (!isExpectedDocument(frame.url, document)) return;
  return role;
}

export function registerRenderer(
  contents: WebContents,
  role: RendererRole,
  documentUrl: string
): void {
  const document = new URL(documentUrl);
  document.hash = '';
  // Native notifications and clipboard access use the main process, not browser permissions.
  contents.session.setPermissionCheckHandler(() => false);
  contents.session.setPermissionRequestHandler((_contents, _permission, grant) => grant(false));
  renderers.set(contents, { role, document });
  contents.once('destroyed', () => renderers.delete(contents));

  contents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame || !isExpectedDocument(event.url, document)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (role === 'main' && isExpectedDocument(contents.getURL(), document) && isWebLink(url)) {
      void shell.openExternal(new URL(url).href).catch(() => {
        // A missing OS browser must not turn a denied popup into an unhandled rejection.
        console.warn('Could not open external web link.');
      });
    }
    return { action: 'deny' };
  });
}
