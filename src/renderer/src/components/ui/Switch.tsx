'use client';

import * as React from 'react';
import { cn } from 'cn';
import { Switch as SwitchPrimitive } from 'radix-ui';

function Switch({
  className,
  size = 'default',
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: 'sm' | 'default' | 'lg';
}): React.JSX.Element {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        'peer group/switch relative inline-flex shrink-0 items-center rounded-full border border-transparent transition-all outline-none group-has-[:focus-visible]/field-label:border-transparent group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=default]:h-[24px] data-[size=default]:w-[40px] data-[size=default]:[--switch-thumb-inset:1px] data-[size=sm]:h-[14px] data-[size=sm]:w-[24px] data-[size=sm]:[--switch-thumb-inset:0px] dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-[state=checked]:bg-foreground data-[state=unchecked]:bg-input dark:data-[state=unchecked]:bg-input/80 data-disabled:cursor-not-allowed data-disabled:opacity-50',
        size === 'lg' &&
          'h-7 w-16 cursor-pointer [--switch-thumb-inset:1.5px] after:inset-x-0 after:-inset-y-[5px] data-[state=checked]:border-primary data-[state=checked]:bg-primary dark:data-[state=checked]:bg-primary/50 data-[state=unchecked]:border-border data-[state=unchecked]:bg-foreground/5 dark:data-[state=unchecked]:bg-foreground/5',
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2 start-(--switch-thumb-inset) h-[calc(100%-var(--switch-thumb-inset)*2)] rounded-full transition-[inset-inline-start,translate] duration-200 ease-in-out motion-reduce:transition-none data-[state=checked]:start-[calc(100%-var(--switch-thumb-inset))] data-[state=checked]:-translate-x-full rtl:data-[state=checked]:translate-x-full',
          size === 'lg'
            ? 'w-9 bg-muted-foreground data-[state=checked]:bg-white'
            : 'aspect-square bg-background ring-0 dark:data-[state=checked]:bg-primary-foreground dark:data-[state=unchecked]:bg-foreground'
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
