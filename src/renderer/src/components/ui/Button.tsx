'use client';

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';
import { useDirection } from '@renderer/components/layout/DirectionProvider';
import { Icon, type IconName } from './Icon';
import { Tooltip, TooltipContent, TooltipTrigger } from './Tooltip';

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none cursor-pointer focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-70 dark:disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-foreground text-background hover:bg-foreground/75',
        secondary: 'border-border bg-card text-card-foreground hover:text-foreground',
        outline:
          'border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
        ghost: 'hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
        success:
          'bg-green-600/10 text-green-700 hover:bg-green-600/20 focus-visible:border-green-600/40 focus-visible:ring-green-600/20 dark:bg-green-400/10 dark:text-green-400 dark:hover:bg-green-400/20 dark:focus-visible:ring-green-400/40',
        destructive:
          'bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40',
        link: 'text-primary underline-offset-4 hover:underline'
      },
      size: {
        default:
          'h-10 gap-2 px-3 has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2',
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pe-1.5 has-data-[icon=inline-start]:ps-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pe-1.5 has-data-[icon=inline-start]:ps-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-12 gap-2 px-4 has-data-[icon=inline-end]:pe-2 has-data-[icon=inline-start]:ps-2',
        icon: "size-10 [&_svg:not([class*='size-'])]:size-5",
        'icon-xs':
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-md [&_svg:not([class*='size-'])]:size-3",
        'icon-sm':
          'size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-md',
        'icon-lg': "size-9 [&_svg:not([class*='size-'])]:size-5"
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
);

type ButtonProps = React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    label?: string;
    icon?: IconName;
    iconPosition?: 'start' | 'end';
    loading?: boolean;
    tooltip?: React.ReactNode;
  };

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  label,
  icon,
  iconPosition = 'start',
  loading = false,
  tooltip,
  children,
  disabled,
  onClick,
  onClickCapture,
  tabIndex,
  dir,
  ...props
}: ButtonProps): React.JSX.Element {
  const direction = useDirection();
  const Comp = asChild ? Slot.Root : 'button';
  const isDisabled = disabled || loading;
  const hasChildren = children !== undefined && children !== null;
  const iconElement = icon ? (
    <Icon name={icon} data-icon={`inline-${iconPosition}`} aria-hidden="true" />
  ) : null;

  const content = hasChildren ? (
    children
  ) : (
    <>
      {iconElement}
      {label}
    </>
  );

  function renderContent(value: React.ReactNode): React.JSX.Element {
    return (
      <>
        <span
          data-slot="button-content"
          className={cn(
            'inline-flex min-w-0 items-center justify-center gap-1.5',
            !hasChildren && (iconPosition === 'end' ? 'flex-row-reverse' : 'flex-row'),
            loading && 'opacity-0'
          )}
        >
          {value}
        </span>
        {loading && (
          <span
            data-slot="button-spinner"
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
            aria-hidden="true"
          >
            <Icon name="spinner" />
          </span>
        )}
      </>
    );
  }

  type SlottedChildProps = {
    children?: React.ReactNode;
    onClick?: React.MouseEventHandler<HTMLElement>;
    onClickCapture?: React.MouseEventHandler<HTMLElement>;
    tabIndex?: number;
    'aria-disabled'?: boolean;
  };

  const buttonContent =
    asChild && React.isValidElement<SlottedChildProps>(children)
      ? React.cloneElement(
          children,
          {
            'aria-disabled': isDisabled || children.props['aria-disabled'],
            tabIndex: isDisabled ? -1 : (children.props.tabIndex ?? tabIndex),
            onClickCapture: (event) => {
              if (isDisabled) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }

              children.props.onClickCapture?.(event);
              onClickCapture?.(event as React.MouseEvent<HTMLButtonElement>);
            },
            onClick: (event) => {
              if (isDisabled) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }

              children.props.onClick?.(event);
              onClick?.(event as React.MouseEvent<HTMLButtonElement>);
            }
          },
          renderContent(children.props.children)
        )
      : renderContent(content);

  const button = (
    <Comp
      {...props}
      type={props.type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      dir={dir ?? direction}
      className={cn(
        'relative',
        buttonVariants({ variant, size, className }),
        asChild && isDisabled && 'pointer-events-none'
      )}
      disabled={asChild ? undefined : isDisabled}
      aria-disabled={asChild && isDisabled ? true : props['aria-disabled']}
      aria-busy={loading || undefined}
      tabIndex={asChild && isDisabled ? -1 : tabIndex}
      onClick={asChild ? undefined : onClick}
      onClickCapture={asChild ? undefined : onClickCapture}
    >
      {buttonContent}
    </Comp>
  );

  if (tooltip == null) {
    return button;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export { Button, buttonVariants };
export type { ButtonProps };
