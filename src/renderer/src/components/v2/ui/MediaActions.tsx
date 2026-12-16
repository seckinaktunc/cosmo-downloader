import type { ReactNode } from 'react';

export function MediaActions({ children }: { children: ReactNode }): React.JSX.Element {
  // Keep the blur and fade mounted when a button switches to a confirmation trigger.
  return (
    <div data-slot="media-actions" className="absolute inset-x-3 bottom-3">
      <div className="relative flex items-center inert:opacity-0 motion-safe:transition-opacity [&>button]:w-full [&>button]:min-w-0 [&>button]:flex-1">
        {children}
      </div>
    </div>
  );
}
