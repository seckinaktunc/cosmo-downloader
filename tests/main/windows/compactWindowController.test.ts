import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { CompactWindowController } from '../../../src/main/windows/compactWindowController';

class TestWindow extends EventEmitter {
  webContents = new EventEmitter();
  width = 1180;
  height = 825;
  frameHeight = 8;
  minimum = [1180, 825];
  maximum = [0, 0];
  resizable = true;
  maximizable = true;
  fullScreenable = true;
  maximized = false;
  fullScreen = false;
  destroyed = false;
  deferFullScreenExit = false;
  getNormalBounds = vi.fn(() => ({ x: 40, y: 40, width: 1180, height: 825 }));
  getMinimumSize = vi.fn(() => [...this.minimum]);
  getMaximumSize = vi.fn(() => [...this.maximum]);
  getSize = vi.fn(() => [this.width, this.height]);
  getContentSize = vi.fn(() => [this.width - 16, this.height - this.frameHeight]);
  isResizable = vi.fn(() => this.resizable);
  setResizable = vi.fn((enabled: boolean) => {
    this.resizable = enabled;
  });
  isMaximizable = vi.fn(() => this.maximizable);
  isFullScreenable = vi.fn(() => this.fullScreenable);
  isMaximized = vi.fn(() => this.maximized);
  isFullScreen = vi.fn(() => this.fullScreen);
  isSimpleFullScreen = vi.fn(() => false);
  isDestroyed = vi.fn(() => this.destroyed);
  setMinimumSize = vi.fn((width: number, height: number) => {
    this.minimum = [width, height];
  });
  setMaximumSize = vi.fn((width: number, height: number) => {
    this.maximum = [width, height];
  });
  setContentSize = vi.fn((width: number, height: number) => {
    this.width = width + 16;
    this.height = height + this.frameHeight;
  });
  setSize = vi.fn((width: number, height: number) => {
    this.width = width;
    this.height = height;
  });
  setFullScreenable = vi.fn((enabled: boolean) => {
    this.fullScreenable = enabled;
  });
  setMaximizable = vi.fn((enabled: boolean) => {
    this.maximizable = enabled;
  });
  setFullScreen = vi.fn((enabled: boolean) => {
    if (!this.fullScreenable) return;
    if (!enabled && this.deferFullScreenExit) return;
    this.fullScreen = enabled;
    this.emit(enabled ? 'enter-full-screen' : 'leave-full-screen');
  });
  setSimpleFullScreen = vi.fn();
  maximize = vi.fn(() => {
    this.maximized = true;
    this.emit('maximize');
  });
  unmaximize = vi.fn(() => {
    this.maximized = false;
    this.emit('unmaximize');
  });
}

function setup(): { window: TestWindow; controller: CompactWindowController } {
  const window = new TestWindow();
  const controller = new CompactWindowController(window as unknown as BrowserWindow);
  return { window, controller };
}

describe('CompactWindowController', () => {
  it('locks both axes and disables native resizing in compact mode', () => {
    const { window, controller } = setup();
    controller.setCompactMode({ enabled: true, contentHeight: 160 });

    expect(window.getSize()[0]).toBe(864);
    expect(window.getContentSize()).toEqual([848, 160]);
    expect(window.minimum).toEqual([864, 168]);
    expect(window.maximum).toEqual(window.minimum);
    expect(window.resizable).toBe(false);
    expect(window.maximizable).toBe(false);
    expect(window.fullScreenable).toBe(false);
  });

  it('follows content changes and restores the expanded size and constraints', () => {
    const { window, controller } = setup();
    controller.setCompactMode({ enabled: true, contentHeight: 160 });
    controller.setCompactMode({ enabled: true, contentHeight: 205.5 });
    expect(window.getContentSize()[1]).toBe(206);

    window.width = 1300;
    controller.setCompactMode({ enabled: false });
    expect(window.getSize()).toEqual([1180, 825]);
    expect(window.minimum).toEqual([1180, 825]);
    expect(window.maximum).toEqual([0, 0]);
    expect(window.resizable).toBe(true);
    expect(window.maximizable).toBe(true);
    expect(window.fullScreenable).toBe(true);
    expect(controller.enabled).toBe(false);
  });

  it('only fits new content measurements and preserves an initially fixed window', () => {
    const { window, controller } = setup();
    window.resizable = false;
    controller.setCompactMode({ enabled: true, contentHeight: 64 });
    controller.setCompactMode({ enabled: true, contentHeight: 64 });
    expect(window.setContentSize).toHaveBeenCalledTimes(1);
    controller.setCompactMode({ enabled: true, contentHeight: 80 });
    expect(window.getSize()).toEqual([864, 88]);
    expect(window.minimum).toEqual([864, 88]);
    expect(window.maximum).toEqual(window.minimum);
    expect(window.resizable).toBe(false);
    controller.setCompactMode({ enabled: false });
    expect(window.getSize()).toEqual([1180, 825]);
    expect(window.resizable).toBe(false);
  });

  it('leaves maximized mode and restores it when expanded again', () => {
    const { window, controller } = setup();
    window.maximized = true;
    controller.setCompactMode({ enabled: true, contentHeight: 160 });
    expect(window.maximized).toBe(false);
    expect(window.getContentSize()[1]).toBe(160);

    controller.setCompactMode({ enabled: false });
    expect(window.maximized).toBe(true);
    expect(window.maximum).toEqual([0, 0]);
  });

  it('waits for fullscreen to exit and uses the latest measured height', () => {
    const { window, controller } = setup();
    window.fullScreen = true;
    window.deferFullScreenExit = true;
    controller.setCompactMode({ enabled: true, contentHeight: 160 });
    controller.setCompactMode({ enabled: true, contentHeight: 208 });
    expect(window.setContentSize).not.toHaveBeenCalled();

    window.fullScreen = false;
    window.emit('leave-full-screen');
    expect(window.getContentSize()[1]).toBe(208);
    controller.setCompactMode({ enabled: false });
    expect(window.fullScreen).toBe(true);
  });

  it('blocks fullscreen shortcuts and native fullscreen/maximize while compact', () => {
    const { window, controller } = setup();
    controller.setCompactMode({ enabled: true, contentHeight: 160 });
    for (const input of [{ key: 'F11' }, { key: 'f', control: true, meta: true }]) {
      const event = { preventDefault: vi.fn() };
      window.webContents.emit('before-input-event', event, input);
      expect(event.preventDefault).toHaveBeenCalledOnce();
    }
    window.setFullScreen(true);
    window.maximize();
    expect(window.fullScreen).toBe(false);
    expect(window.maximized).toBe(false);
    expect(window.getContentSize()[1]).toBe(160);

    controller.setCompactMode({ enabled: false });
    const event = { preventDefault: vi.fn() };
    window.webContents.emit('before-input-event', event, { key: 'F11' });
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('ignores stale fullscreen completion after compact mode is disabled', () => {
    const { window, controller } = setup();
    controller.setCompactMode({ enabled: true, contentHeight: 160 });
    controller.setCompactMode({ enabled: false });
    window.emit('leave-full-screen');
    expect(window.getSize()[1]).toBe(825);
  });
});
