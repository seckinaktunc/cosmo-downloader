'use client';

import * as React from 'react';
import { cn } from 'cn';
import { Progress as ProgressPrimitive } from 'radix-ui';

type ProgressProps = React.ComponentProps<typeof ProgressPrimitive.Root> & {
  shimmer?: boolean;
};

function Progress({
  className,
  value,
  max = 100,
  shimmer = false,
  ...props
}: ProgressProps): React.JSX.Element {
  const percent = ((value ?? 0) / max) * 100;
  const highlight = shimmer && (
    <span
      aria-hidden="true"
      className="shimmer [--shimmer-color:color-mix(in_oklch,var(--primary)_55%,white)] shimmer-duration-1500 pointer-events-none absolute inset-0 bg-clip-border! text-transparent"
    />
  );

  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={value}
      max={max}
      className={cn('relative h-2 w-full overflow-hidden rounded-full bg-foreground/10', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="relative h-full overflow-hidden bg-linear-to-r from-primary/75 to-primary dark:from-primary/25 motion-safe:transition-[width]"
        style={{ width: `${percent}%` }}
      >
        {value != null && highlight}
      </ProgressPrimitive.Indicator>
      {value == null && highlight}
    </ProgressPrimitive.Root>
  );
}

export { Progress };
