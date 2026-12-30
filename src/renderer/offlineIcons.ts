import { icons as flags, type IconifyJSON } from '@iconify-json/flag';
import { icons as logos } from '@iconify-json/logos';

// Run only while loading the build configuration. Keep the renderer offline
// without making it parse entire Iconify collections on startup.
function icon(collection: IconifyJSON, name: string): IconifyJSON['icons'][string] {
  const glyph = collection.icons[name];
  if (!glyph?.body) throw new Error(`Missing bundled icon ${collection.prefix}:${name}`);
  return { width: collection.width, height: collection.height, ...glyph };
}

export const offlineIcons = {
  logos: {
    chrome: icon(logos, 'chrome'),
    edge: icon(logos, 'microsoft-edge'),
    firefox: icon(logos, 'firefox'),
    brave: icon(logos, 'brave'),
    opera: icon(logos, 'opera'),
    vivaldi: icon(logos, 'vivaldi'),
    safari: icon(logos, 'safari'),
    google: icon(logos, 'google-icon'),
    instagram: icon(logos, 'instagram-icon'),
    youtube: icon(logos, 'youtube-icon'),
    tiktok: icon(logos, 'tiktok-icon'),
    x: icon(logos, 'twitter'),
    vimeo: icon(logos, 'vimeo-icon'),
    twitch: icon(logos, 'twitch'),
    facebook: icon(logos, 'facebook'),
    reddit: icon(logos, 'reddit-icon'),
    soundcloud: icon(logos, 'soundcloud'),
    discord: icon(logos, 'discord-icon')
  },
  flags: {
    us: icon(flags, 'us-1x1'),
    tr: icon(flags, 'tr-1x1'),
    cn: icon(flags, 'cn-1x1')
  }
};
