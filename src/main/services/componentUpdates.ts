import versions from '../../shared/binaryVersions.json';
import type { ComponentUpdate } from '../../shared/engineUpdate';
import { isVersionGreater } from './updateNotifierHelpers';

async function checkComponent(
  name: ComponentUpdate['name'],
  currentVersion: string
): Promise<ComponentUpdate> {
  const endpoint =
    name === 'Deno' ? 'denoland/deno/releases/latest' : 'FFmpeg/FFmpeg/tags?per_page=100';
  try {
    const response = await fetch('https://api.github.com/repos/' + endpoint, {
      signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Cosmo-Downloader' }
    });
    if (!response.ok) throw new Error('Component release unavailable');
    const data = await response.json();
    let latestVersion: string | undefined;
    if (name === 'Deno') {
      latestVersion = /^v(\d+\.\d+\.\d+)$/.exec(data?.tag_name)?.[1];
    } else if (Array.isArray(data)) {
      for (const tag of data) {
        const version = /^n(\d+\.\d+(?:\.\d+)?)$/.exec(tag?.name)?.[1];
        if (version && (!latestVersion || isVersionGreater(version, latestVersion)))
          latestVersion = version;
      }
    }
    if (!latestVersion) throw new Error('No stable component version');
    return {
      name,
      currentVersion,
      latestVersion,
      status: isVersionGreater(latestVersion, currentVersion) ? 'available' : 'current'
    };
  } catch {
    return { name, currentVersion, status: 'error' };
  }
}

// These components ship with the app. Only yt-dlp is independently installable.
export function checkBundledComponents(): Promise<ComponentUpdate[]> {
  return Promise.all([
    checkComponent('Deno', versions.deno),
    checkComponent('FFmpeg', process.platform === 'linux' ? versions.linuxFFmpeg : versions.ffmpeg)
  ]);
}
