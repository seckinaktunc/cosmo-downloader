import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { applyWindowMinimumHeight } from '../../../src/main/windows/windowHeight';

class TestWindow {
  isMaximized = vi.fn(() => false);
  isFullScreen = vi.fn(() => false);
  getMinimumSize = vi.fn(() => [1180, 825]);
  getSize = vi.fn(() => [1280, 825]);
  getContentSize = vi.fn(() => [1280, 817]);
  setMinimumSize = vi.fn();
  setSize = vi.fn();
}

describe('applyWindowMinimumHeight', () => {
  it.each(['isMaximized', 'isFullScreen'] as const)(
    'ignores enlarged measurements while %s and accepts a fresh measurement on restore',
    (mode) => {
      const window = new TestWindow();
      const browser = window as unknown as BrowserWindow;
      window[mode].mockReturnValue(true);
      expect(applyWindowMinimumHeight(browser, 1392, true)).toBe(false);
      expect(window.setMinimumSize).not.toHaveBeenCalled();
      expect(window.setSize).not.toHaveBeenCalled();

      window[mode].mockReturnValue(false);
      expect(applyWindowMinimumHeight(browser, 800, true)).toBe(true);
      expect(window.setMinimumSize).toHaveBeenCalledWith(1180, 808);
      expect(window.setSize).toHaveBeenCalledWith(1280, 808);
    }
  );

  it('keeps a manual height unless the content needs more room', () => {
    const window = new TestWindow();
    const browser = window as unknown as BrowserWindow;
    window.getSize.mockReturnValue([1280, 950]);
    window.getContentSize.mockReturnValue([1280, 942]);
    applyWindowMinimumHeight(browser, 800, true);
    expect(window.setMinimumSize).toHaveBeenCalledWith(1180, 808);
    expect(window.setSize).not.toHaveBeenCalled();

    applyWindowMinimumHeight(browser, 960, true);
    expect(window.setSize).toHaveBeenCalledWith(1280, 968);
  });

  it('continues to treat V1 measurements as outer window minimums', () => {
    const window = new TestWindow();
    applyWindowMinimumHeight(window as unknown as BrowserWindow, 800, false);
    expect(window.setMinimumSize).toHaveBeenCalledWith(1180, 800);
    expect(window.setSize).not.toHaveBeenCalled();
  });
});
