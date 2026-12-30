import type { ScrubPreviewHeaders } from '../../shared/types';

function permitted([key, value]: [string, unknown]): boolean {
  return (
    /^(accept|accept-language|user-agent|referer|origin)$/i.test(key) &&
    typeof value === 'string' &&
    value.length <= 8192 &&
    value.trim().length > 0 &&
    !/[\r\n\0]/.test(value)
  );
}

export function validPreviewHeaders(value: unknown): boolean {
  return (
    value != null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(permitted)
  );
}

// Provider data may include authentication fields. Keep only the headers
// already used by storyboard requests, before cache, IPC or persistence.
export function normalizePreviewHeaders(value: unknown): ScrubPreviewHeaders | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return;
  const entries = Object.entries(value)
    .filter((entry): entry is [string, string] => permitted(entry))
    .sort(([left], [right]) => left.localeCompare(right));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function needsPreviewHeaderCleanup(metadata: Record<string, unknown>): boolean {
  const preview = metadata.scrubPreview;
  return (
    preview != null &&
    typeof preview === 'object' &&
    'headers' in preview &&
    !validPreviewHeaders(preview.headers)
  );
}
