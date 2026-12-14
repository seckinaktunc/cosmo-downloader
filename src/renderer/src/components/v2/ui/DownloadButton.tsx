import { Button } from '@renderer/components/v2/ui/Button';
import { Logo } from '@renderer/components/v2/ui/Logo';
import { cn } from '@renderer/lib/utils';
import React from 'react';

interface DownloadButtonProps {
  compact?: boolean;
}

export default function DownloadButton({
  compact = false
}: DownloadButtonProps): React.JSX.Element {
  return (
    <Button size="lg" className={cn('h-full', compact ? 'w-28 rounded-s-none' : 'w-48')}>
      <div className="flex items-center gap-3">
        <Logo />
        <span className="">{compact ? 'Start' : 'Start download'}</span>
      </div>
    </Button>
  );
}
