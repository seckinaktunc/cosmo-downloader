import type { VideoMetadata, ExportSettings, AppSettings } from './types';

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitizeFilename(input: string, fallback = 'video'): string {
  const withoutIllegalCharacters = Array.from(input)
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || /[<>:"/\\|?*]/.test(character) ? ' ' : character;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');

  const sanitized = withoutIllegalCharacters.length > 0 ? withoutIllegalCharacters : fallback;
  if (WINDOWS_RESERVED_NAMES.test(sanitized)) {
    return `_${sanitized}`;
  }

  return sanitized.slice(0, 180);
}

export function downloadDirectory(settings: AppSettings): string {
  return (
    (settings.rememberLastDownloadLocation !== false && settings.lastDownloadDirectory) ||
    settings.defaultDownloadLocation
  );
}

export function formatFileName(
  template: string,
  metadata: VideoMetadata,
  options: ExportSettings
): string {
  if (!template || template === '{title}') return sanitizeFilename(metadata.title);
  const source = metadata.webpageUrl ?? metadata.url;
  const url = URL.canParse(source) ? new URL(source) : undefined;
  const resolution = options.resolution === 'auto' ? metadata.maxResolution : options.resolution;
  const fields: Record<string, string> = {
    title: sanitizeFilename(metadata.title),
    uploader: metadata.uploader ?? '',
    platform: metadata.platform ?? url?.hostname ?? '',
    id:
      metadata.mediaId ??
      url?.searchParams.get('v') ??
      url?.pathname.split('/').filter(Boolean).at(-1) ??
      '',
    resolution: resolution ? String(resolution) + 'p' : 'auto',
    format: options.outputFormat,
    date:
      metadata.uploadDate?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') ??
      metadata.fetchedAt?.slice(0, 10) ??
      new Date().toISOString().slice(0, 10),
    playlist: metadata.playlistTitle ?? (metadata.playlist ? metadata.title : ''),
    index: metadata.playlistIndex != null ? String(metadata.playlistIndex).padStart(2, '0') : ''
  };
  const stem = template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.hasOwn(fields, key) ? fields[key] : match
  );
  return sanitizeFilename(stem, sanitizeFilename(metadata.title));
}
