import type { BrowserWindow } from 'electron';

export function applyWindowMinimumHeight(window: BrowserWindow, height: number): boolean {
  const enlarged = window.isMaximized() || window.isFullScreen();
  // A minimum set while enlarged also constrains the bounds Electron restores.
  if (enlarged) return false;

  const [width, currentHeight] = window.getSize();
  const [minWidth, previousMinimum] = window.getMinimumSize();
  // The renderer measures the client area. Electron's minimum applies to the outer window.
  const frameHeight = currentHeight - window.getContentSize()[1];
  const minimum = Math.max(1, Math.round(height) + frameHeight);
  if (minimum !== previousMinimum) window.setMinimumSize(minWidth, minimum);

  // Follow a shrinking minimum only if the user hadn't made the window taller.
  const wasFitted = currentHeight === previousMinimum;
  if (currentHeight < minimum || (wasFitted && currentHeight > minimum)) {
    window.setSize(width, minimum);
  }
  return true;
}
