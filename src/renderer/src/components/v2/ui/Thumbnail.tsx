import { Icon, IconName } from '@renderer/components/v2/ui/Icon';
import { formatDuration } from '@renderer/lib/formatters';
import { cn } from '@renderer/lib/utils';
import { ComponentSize } from '@renderer/types/component.types';
import React from 'react';

type ThumbnailProps = {
  src?: string;
  title?: string;
  duration?: number;
  badge?: string;
  className?: string;
  imageClassName?: string;
  placeholderClassName?: string;
  size?: ComponentSize;
  showPlaceholderIcon?: boolean;
  actions?: ThumbnailAction[];
  actionsEnabled?: boolean;
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void;
};

export type ThumbnailAction = {
  id: string;
  label: string;
  icon: IconName;
  disabled?: boolean;
  feedbackLabel?: string;
  failureLabel?: string;
  onSelect: () => boolean | void | Promise<boolean | void>;
};

export default function Thumbnail({
  src,
  title,
  duration,
  className
}: ThumbnailProps): React.JSX.Element {
  const [failedSrc, setFailedSrc] = React.useState<string>();
  return (
    <div
      className={cn(
        'relative flex items-center justify-center aspect-video h-20 rounded-lg bg-background/25 shrink-0 border overflow-hidden',
        className
      )}
    >
      {src && src !== failedSrc ? (
        <img
          src={src}
          alt={title ?? ''}
          onError={() => setFailedSrc(src)}
          className="h-full object-contain"
        />
      ) : (
        <Icon name="photo" className="size-8 opacity-15" strokeWidth={1} />
      )}
      {!!duration && (
        <span className="absolute bottom-1 right-1 text-sm px-1.5 py-0.5 rounded-sm bg-black/75 font-semibold">
          {formatDuration(duration)}
        </span>
      )}
    </div>
  );
}
