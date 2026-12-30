import * as React from 'react';
import { cn } from 'cn';
import { Icon as IconifyIcon, type IconProps as IconifyProps } from '@iconify/react/offline';
import { icons as logoCollection } from '@iconify-json/logos';
import AppIcon from '@renderer/components/miscellaneous/AppIcon';

const logoDefaults = { width: logoCollection.width, height: logoCollection.height };

const logos = {
  chrome: { ...logoDefaults, ...logoCollection.icons.chrome },
  edge: { ...logoDefaults, ...logoCollection.icons['microsoft-edge'] },
  firefox: { ...logoDefaults, ...logoCollection.icons.firefox },
  brave: { ...logoDefaults, ...logoCollection.icons.brave },
  opera: { ...logoDefaults, ...logoCollection.icons.opera },
  vivaldi: { ...logoDefaults, ...logoCollection.icons.vivaldi },
  safari: { ...logoDefaults, ...logoCollection.icons.safari },
  google: { ...logoDefaults, ...logoCollection.icons['google-icon'] },
  cosmo: AppIcon,
  instagram: { ...logoDefaults, ...logoCollection.icons['instagram-icon'] },
  youtube: { ...logoDefaults, ...logoCollection.icons['youtube-icon'] },
  youtubeMusic: {
    width: 24,
    height: 24,
    body: '<circle cx="12" cy="12" r="12" fill="#f03"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="#fff"/><path fill="#fff" d="M10 8.5v7l6-3.5z"/>'
  },
  tiktok: { ...logoDefaults, ...logoCollection.icons['tiktok-icon'] },
  x: { ...logoDefaults, ...logoCollection.icons['twitter'] },
  vimeo: { ...logoDefaults, ...logoCollection.icons['vimeo-icon'] },
  twitch: { ...logoDefaults, ...logoCollection.icons['twitch'] },
  facebook: { ...logoDefaults, ...logoCollection.icons['facebook'] },
  reddit: { ...logoDefaults, ...logoCollection.icons['reddit-icon'] },
  soundcloud: { ...logoDefaults, ...logoCollection.icons['soundcloud'] },
  discord: { ...logoDefaults, ...logoCollection.icons['discord-icon'] }
} as const;

type LogoName = keyof typeof logos;

type IconLogoProps = Omit<IconifyProps, 'icon' | 'ssr'> & {
  name: Exclude<LogoName, 'cosmo'>;
  size?: number | string;
};

type CosmoLogoProps = React.ComponentProps<'span'> & {
  name?: 'cosmo';
  size?: number | string;
  height?: number | string;
  width?: number | string;
};

type LogoProps = IconLogoProps | CosmoLogoProps;

function isCosmoLogo(props: LogoProps): props is CosmoLogoProps {
  return props.name === undefined || props.name === 'cosmo';
}

function Logo(props: LogoProps): React.JSX.Element {
  if (isCosmoLogo(props)) {
    const { name, size = 20, height, width, className, ...spanProps } = props;
    const logoStyle: React.CSSProperties = {
      height: height ?? (width == null ? size : 'auto'),
      width: width ?? 'auto'
    };

    return (
      <span
        {...spanProps}
        data-slot="logo"
        data-name={name ?? 'cosmo'}
        role={spanProps.role ?? 'img'}
        aria-label={spanProps['aria-label'] ?? 'Cosmo Downloader'}
        className={cn('inline-block shrink-0 align-middle', className)}
      >
        <AppIcon style={logoStyle} />
      </span>
    );
  }

  const { name, size = 20, height, width, className, ...iconProps } = props;

  return (
    <IconifyIcon
      icon={logos[name]}
      data-slot="logo"
      data-name={name}
      height={height ?? size}
      width={width}
      className={cn(
        // TikTok's center inherits fill; its explicit accent colors stay fixed.
        name === 'tiktok' && 'fill-black dark:fill-white',
        // Instagram is monochrome, but sets its fill directly on the path.
        name === 'instagram' && 'dark:[&_path]:fill-white',
        className
      )}
      aria-hidden="true"
      {...iconProps}
      ssr
    />
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export { Logo, logos };
export type { LogoName, LogoProps };
