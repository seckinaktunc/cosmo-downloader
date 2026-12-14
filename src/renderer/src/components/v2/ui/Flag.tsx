'use client';

import { useId } from 'react';
import { cn } from 'cn';
import { Icon as IconifyIcon, type IconProps as IconifyProps } from '@iconify/react/offline';
import { countryFlags as flags } from '@/src/v2/lib/country-flags';

type FlagName = keyof typeof flags;
type FlagProps = Omit<IconifyProps, 'icon' | 'ssr'> & {
  name: FlagName;
  size?: number | string;
};

function Flag({
  name,
  id,
  size = 24,
  height,
  width,
  className,
  ...props
}: FlagProps): React.JSX.Element {
  // Iconify scopes SVG masks to this ID instead of its process-wide counter.
  // React IDs stay consistent between server rendering and hydration.
  const generatedId = useId();
  return (
    <IconifyIcon
      id={id || `flag-${generatedId}`}
      icon={flags[name]}
      data-slot="flag"
      data-name={name}
      height={height ?? size}
      width={width ?? size}
      className={cn('shrink-0', className)}
      aria-hidden="true"
      {...props}
      ssr
    />
  );
}

export { Flag, flags };
export type { FlagName, FlagProps };
