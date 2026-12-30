import type { ReactNode } from 'react';

export const mediaScrollArea =
  'scroll-fade-y min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]';

export function MediaActions({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <footer
      data-slot="media-actions"
      className="mt-auto flex shrink-0 items-center gap-2 border-t p-3 [&>button]:min-w-0 [&>button]:flex-1"
    >
      {children}
    </footer>
  );
}
