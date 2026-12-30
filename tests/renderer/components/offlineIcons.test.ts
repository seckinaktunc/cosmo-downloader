import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Logo, type LogoName } from '@renderer/components/ui/Logo';
import { Flag } from '@renderer/components/ui/Flag';
import { SUPPORTED_LOCALES } from '@renderer/i18n';

it('renders all app, provider, platform, browser and language icons without a network', () => {
  const names: LogoName[] = [
    'chrome',
    'edge',
    'firefox',
    'brave',
    'opera',
    'vivaldi',
    'safari',
    'google',
    'cosmo',
    'instagram',
    'youtube',
    'youtubeMusic',
    'tiktok',
    'x',
    'vimeo',
    'twitch',
    'facebook',
    'reddit',
    'soundcloud',
    'discord'
  ];
  for (const name of names) {
    const markup = renderToStaticMarkup(createElement(Logo, name === 'cosmo' ? {} : { name }));
    expect(markup).toContain('<svg');
    expect(markup).toContain(`data-name="${name}"`);
  }
  for (const locale of SUPPORTED_LOCALES) {
    expect(renderToStaticMarkup(createElement(Flag, { name: locale.flag }))).toContain('<svg');
  }
});
