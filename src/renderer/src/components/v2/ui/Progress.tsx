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
        className="size-full bg-linear-to-r from-primary/25 to-primary motion-safe:transition-transform"
        style={{ transform: `translateX(-${100 - percent}%)` }}
      />
      {/* Shimmer across the track until the download reports a nonzero percentage. */}
      {shimmer && (
        <span
          aria-hidden="true"
          className="shimmer shimmer-color-white/60 shimmer-duration-1500 pointer-events-none absolute inset-y-0 left-0 bg-clip-border! text-transparent"
          style={{ width: `${percent || 100}%` }}
        />
      )}
    </ProgressPrimitive.Root>
  );
}

export { Progress };
