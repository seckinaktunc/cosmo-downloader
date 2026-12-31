export type Desktop = "macOS" | "Windows" | "Linux";

export function currentDesktop(): Desktop | "unknown" {
  const { platform, userAgent, maxTouchPoints } = navigator;
  // iPadOS can report MacIntel, and Android often reports Linux.
  if (/Android|iPhone|iPad|iPod|CrOS/i.test(userAgent)) return "unknown";
  if (/^Mac/i.test(platform) && maxTouchPoints <= 1) return "macOS";
  if (/^Win/i.test(platform)) return "Windows";
  if (/^Linux/i.test(platform)) return "Linux";
  return "unknown";
}
