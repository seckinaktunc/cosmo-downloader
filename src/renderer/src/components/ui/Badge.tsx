'use client';

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { useDirection } from '@renderer/components/layout/DirectionProvider';
import { Icon, type IconName } from './Icon';

const badgeVariants = cva(
  'group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-md border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 has-data-[icon=inline-end]:pe-1.5 has-data-[icon=inline-start]:ps-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground [a]:hover:bg-primary/80',
        secondary: 'bg-secondary/30 text-secondary [a]:hover:bg-secondary/80',
        success:
          'bg-green-600/10 text-green-700 focus-visible:ring-green-600/20 dark:bg-green-400/10 dark:text-green-400 dark:focus-visible:ring-green-400/40 [a]:hover:bg-green-600/20 dark:[a]:hover:bg-green-400/20',
        destructive:
          'bg-destructive/10 text-destructive focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20',
        outline: 'border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground',
        ghost: 'hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50',
        link: 'text-primary underline-offset-4 hover:underline'
      }
    },
    defaultVariants: {
      variant: 'default'
    }
  }
);

type BadgeProps = Omit<React.ComponentProps<'span'>, 'children'> &
  VariantProps<typeof badgeVariants> & {
    label: string;
    icon?: IconName;
    iconPosition?: 'start' | 'end';
  };

function Badge({
  className,
  variant = 'default',
  label,
  icon,
  iconPosition = 'start',
  dir,
  ...props
}: BadgeProps): React.JSX.Element {
  const direction = useDirection();

  return (
    <span
      {...props}
      data-slot="badge"
      data-variant={variant}
      dir={dir ?? direction}
      className={cn(
        badgeVariants({ variant }),
        iconPosition === 'end' ? 'flex-row-reverse' : 'flex-row',
        className
      )}
    >
      {icon && <Icon name={icon} data-icon={`inline-${iconPosition}`} aria-hidden="true" />}
      {label}
    </span>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export { Badge, badgeVariants };
export type { BadgeProps };
