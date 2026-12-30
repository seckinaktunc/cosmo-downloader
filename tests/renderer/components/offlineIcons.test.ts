import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Logo, type LogoName } from '@renderer/components/ui/Logo';
import { Flag } from '@renderer/components/ui/Flag';
import { SUPPORTED_LOCALES } from '@renderer/i18n';
import { Button } from '@renderer/components/ui/Button';
import { Icon, icons, type IconName } from '@renderer/components/ui/Icon';

it('renders each mapped icon and all button sizes offline, including disabled variants', () => {
  for (const name of Object.keys(icons) as IconName[]) {
    expect(renderToStaticMarkup(createElement(Icon, { name }))).toContain('<svg');
  }
  for (const size of [
    'xs',
    'sm',
    'default',
    'lg',
    'icon',
    'icon-xs',
    'icon-sm',
    'icon-lg'
  ] as const) {
    for (const disabled of [false, true]) {
      const markup = renderToStaticMarkup(
        createElement(Button, { size, disabled, icon: 'download', 'aria-label': 'Download' })
      );
      expect(markup).toContain('data-size="' + size + '"');
      expect(markup).toContain('<svg');
      expect(markup.includes(' disabled=""')).toBe(disabled);
    }
  }
});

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
