import * as React from 'react';
import { cn } from 'cn';
import { Icon as IconifyIcon, type IconProps as IconifyProps } from '@iconify/react/offline';
import AppIcon from '@renderer/components/ui/AppIcon';

const logos = {
  ...__COSMO_ICONS__.logos,
  cosmo: AppIcon,
  youtubeMusic: {
    width: 24,
    height: 24,
    body: '<circle cx="12" cy="12" r="12" fill="#f03"/><circle cx="12" cy="12" r="7.5" fill="none" stroke="#fff"/><path fill="#fff" d="M10 8.5v7l6-3.5z"/>'
  }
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

export { Logo };
export type { LogoName, LogoProps };
