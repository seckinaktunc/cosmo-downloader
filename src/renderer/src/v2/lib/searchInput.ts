import type { LogoName } from '@renderer/components/v2/ui/Logo';
import type { SearchProvider, SearchQuery } from '../../../../shared/search';
import { normalizeInputUrl, validateUrl } from '../../../../shared/url';

const shortcuts: Record<string, SearchProvider> = {
  '@yt': 'youtube',
  '@music': 'youtubeMusic',
  '@sc': 'soundcloud'
};

export function getSearchShortcut(input: string): SearchQuery | undefined {
  const match = /^(@yt|@music|@sc)\s+(.*)$/i.exec(input);
  return match ? { provider: shortcuts[match[1].toLowerCase()], query: match[2] } : undefined;
}

type InputKind = 'empty' | 'query' | 'url' | 'incomplete';

export function classifyInput(input: string): InputKind {
  const text = input.trim();
  if (!text) return 'empty';
  if (/^https?:?\/{0,2}$/i.test(text) || Object.hasOwn(shortcuts, text.toLowerCase()))
    return 'incomplete';
  // validateUrl alone also accepts single search words as scheme-less hostnames.
  const explicit = /^https?:\/\//i.test(text);
  const bareDomain =
    /^(?:[^\s/:@?#]+\.(?:\p{L}{2,}|xn--[\w-]+)|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:[/?#]\S*)?$/iu.test(
      text
    );
  if (explicit || bareDomain) return validateUrl(text).isValid ? 'url' : 'incomplete';
  if (
    /^(?:[a-z][\w+.-]*:\/|https?:|www\.|mailto:|data:|javascript:)/i.test(text) ||
    /https?:\/\//i.test(text)
  )
    return 'incomplete';
  return 'query';
}

export function pastedLink(text: string): string | undefined {
  const trimmed = text.trim();
  if (!/\s/.test(trimmed)) return classifyInput(trimmed) === 'url' ? trimmed : undefined;
  return trimmed
    .split(/\s+/)
    .map((word) => word.replace(/[),.;]+$/g, ''))
    .find((word) => classifyInput(word) === 'url');
}

const domains: Record<string, Exclude<LogoName, 'cosmo'>> = {
  'music.youtube.com': 'youtubeMusic',
  'youtube.com': 'youtube',
  'youtu.be': 'youtube',
  'youtube-nocookie.com': 'youtube',
  'soundcloud.com': 'soundcloud',
  'tiktok.com': 'tiktok',
  'instagram.com': 'instagram',
  'twitter.com': 'x',
  'x.com': 'x',
  'vimeo.com': 'vimeo',
  'twitch.tv': 'twitch',
  'facebook.com': 'facebook',
  'fb.watch': 'facebook',
  'reddit.com': 'reddit',
  'redd.it': 'reddit',
  'discord.com': 'discord',
  'discordapp.com': 'discord',
  'google.com': 'google'
};

export function linkLogo(input: string): Exclude<LogoName, 'cosmo'> | undefined {
  const address = normalizeInputUrl(input);
  if (!URL.canParse(address)) return undefined;
  const { hostname } = new URL(address);
  const domain = Object.keys(domains).find(
    (key) => hostname === key || hostname.endsWith(`.${key}`)
  );
  return domain ? domains[domain] : undefined;
}
