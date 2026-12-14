import type { BrowserWindow } from 'electron';
import type { CompactModeRequest } from '../../shared/types';

type ExpandedWindowState = {
  width: number;
  height: number;
  minimumSize: number[];
  maximumSize: number[];
  maximizable: boolean;
  fullScreenable: boolean;
  maximized: boolean;
  fullScreen: boolean;
};

const COMPACT_WINDOW_WIDTH = 800;

export class CompactWindowController {
  private contentHeight: number | null = null;
  private expandedState: ExpandedWindowState | null = null;
  private needsCompactWidth = false;

  constructor(private readonly window: BrowserWindow) {
    window.on('enter-full-screen', () => {
      if (this.enabled) this.disableFullScreen();
    });
    window.on('leave-full-screen', () => {
      if (this.enabled) window.setFullScreenable(false);
      this.fitContent();
    });
    window.on('maximize', () => {
      if (this.enabled) window.unmaximize();
    });
    window.on('unmaximize', () => this.fitContent());
    window.webContents.on('before-input-event', (event, input) => {
      if (
        this.enabled &&
        (input.key === 'F11' || (input.key.toLowerCase() === 'f' && input.control && input.meta))
      ) {
        event.preventDefault();
      }
    });
  }

  get enabled(): boolean {
    return this.contentHeight != null;
  }

  setCompactMode(request: CompactModeRequest): void {
    if (this.window.isDestroyed()) return;
    if (!request.enabled) {
      this.restoreExpandedWindow();
      return;
    }

    if (!this.expandedState) {
      this.expandedState = {
        width: this.window.getNormalBounds().width,
        height: this.window.getNormalBounds().height,
        minimumSize: this.window.getMinimumSize(),
        maximumSize: this.window.getMaximumSize(),
        maximizable: this.window.isMaximizable(),
        fullScreenable: this.window.isFullScreenable(),
        maximized: this.window.isMaximized(),
        fullScreen: this.window.isFullScreen()
      };
      this.needsCompactWidth = true;
    }

    this.contentHeight = Math.ceil(request.contentHeight);
    this.disableFullScreen();
    this.window.setMaximizable(false);
    if (process.platform === 'darwin' && this.window.isSimpleFullScreen()) {
      this.window.setSimpleFullScreen(false);
    }
    if (this.window.isMaximized()) this.window.unmaximize();
    this.fitContent();
  }

  private disableFullScreen(): void {
    if (this.window.isFullScreen()) {
      // Exit before disabling the capability, including asynchronous macOS transitions.
      this.window.setFullScreenable(true);
      this.window.setFullScreen(false);
    }
    if (!this.window.isFullScreen()) this.window.setFullScreenable(false);
  }

  private fitContent(): void {
    const height = this.contentHeight;
    const previous = this.expandedState;
    if (
      height == null ||
      !previous ||
      this.window.isDestroyed() ||
      this.window.isFullScreen() ||
      this.window.isMaximized()
    ) {
      return;
    }

    const [outerWidth, outerHeight] = this.window.getSize();
    const [contentWidth, currentHeight] = this.window.getContentSize();
    const targetWidth = this.needsCompactWidth
      ? COMPACT_WINDOW_WIDTH - (outerWidth - contentWidth)
      : contentWidth;
    const targetHeight = height + outerHeight - currentHeight;
    if (
      contentWidth === targetWidth &&
      currentHeight === height &&
      this.window.getMinimumSize()[0] === COMPACT_WINDOW_WIDTH &&
      this.window.getMinimumSize()[1] === targetHeight &&
      this.window.getMaximumSize()[1] === targetHeight
    ) {
      return;
    }

    // Constraints use outer bounds; the measured height is the renderer's client area.
    this.window.setMinimumSize(COMPACT_WINDOW_WIDTH, 1);
    this.window.setMaximumSize(previous.maximumSize[0], targetHeight);
    this.window.setMinimumSize(COMPACT_WINDOW_WIDTH, targetHeight);
    this.needsCompactWidth = false;
    this.window.setContentSize(targetWidth, height);
  }

  private restoreExpandedWindow(): void {
    const previous = this.expandedState;
    this.contentHeight = null;
    this.expandedState = null;
    this.needsCompactWidth = false;
    if (!previous) return;

    this.window.setMaximumSize(previous.maximumSize[0], previous.maximumSize[1]);
    this.window.setMinimumSize(previous.minimumSize[0], previous.minimumSize[1]);
    this.window.setFullScreenable(previous.fullScreenable);
    this.window.setMaximizable(previous.maximizable);
    this.window.setSize(previous.width, previous.height);
    if (previous.maximized) this.window.maximize();
    if (previous.fullScreen) this.window.setFullScreen(true);
  }
}
