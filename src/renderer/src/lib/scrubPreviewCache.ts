// The main process owns the reusable cache. Keep only the current sprite and
// two recent sprites here so crossing a tile boundary doesn't flicker.
const MAX_SPRITES = 3;
const MAX_DATA_URL_BYTES = 4 * 1024 * 1024;

export function rememberSprite(
  previous: ReadonlyMap<string, string>,
  key: string,
  dataUrl: string
): ReadonlyMap<string, string> {
  const next = new Map([[key, dataUrl]]);
  // Data URLs contain ASCII base64. A single larger sprite must still render.
  let bytes = dataUrl.length;
  for (const [id, url] of previous) {
    if (id === key) continue;
    if (next.size >= MAX_SPRITES || bytes + url.length > MAX_DATA_URL_BYTES) break;
    next.set(id, url);
    bytes += url.length;
  }
  return next;
}
