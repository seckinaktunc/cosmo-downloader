import type { BrowserWindow } from 'electron';

export function applyWindowMinimumHeight(
  window: BrowserWindow,
  height: number,
  fitToContent: boolean
): boolean {
  const enlarged = window.isMaximized() || window.isFullScreen();
  // A minimum set while enlarged also constrains the bounds Electron restores.
  if (fitToContent && enlarged) return false;

  const [width, currentHeight] = window.getSize();
  const [minWidth, previousMinimum] = window.getMinimumSize();
  // V2 measures the client area. Electron's minimum applies to the outer window.
  const frameHeight = fitToContent ? currentHeight - window.getContentSize()[1] : 0;
  const minimum = Math.max(1, Math.round(height) + frameHeight);
  if (minimum !== previousMinimum) window.setMinimumSize(minWidth, minimum);

  // Follow a shrinking minimum only if the user hadn't made the window taller.
  const wasFitted = fitToContent && currentHeight === previousMinimum;
  if (!enlarged && (currentHeight < minimum || (wasFitted && currentHeight > minimum))) {
    window.setSize(width, minimum);
  }
  return true;
}
