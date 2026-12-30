import { useState, type ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { formatDuration } from '@renderer/lib/formatters';
import { cn } from '@renderer/lib/utils';
import { Icon } from './Icon';

const thumbnailVariants = cva(
  'relative flex aspect-video shrink-0 items-center justify-center overflow-hidden border bg-background/25',
  {
    variants: {
      size: {
        xs: 'h-12 rounded-md text-[10px]',
        sm: 'h-16 rounded-md text-xs',
        md: 'h-20 rounded-lg text-sm',
        lg: 'h-24 rounded-lg text-sm',
        xl: 'h-28 rounded-xl text-base',
        '2xl': 'h-32 rounded-xl text-base'
      }
    },
    defaultVariants: { size: 'md' }
  }
);

type ThumbnailProps = Omit<ComponentProps<'div'>, 'children'> &
  VariantProps<typeof thumbnailVariants> & {
    src?: string;
    duration?: number;
  };

function Thumbnail({
  src,
  title,
  duration,
  size = 'md',
  className,
  ...props
}: ThumbnailProps): React.JSX.Element {
  const [failedSrc, setFailedSrc] = useState<string>();

  return (
    <div
      {...props}
      data-slot="thumbnail"
      data-size={size}
      className={cn(thumbnailVariants({ size }), className)}
    >
      {src && src !== failedSrc ? (
        <img
          src={src}
          alt={title ?? ''}
          onError={() => setFailedSrc(src)}
          className="size-full object-cover"
        />
      ) : (
        <Icon
          name="photo"
          className="h-2/5 w-auto opacity-40 dark:opacity-15"
          strokeWidth={1}
          aria-hidden="true"
        />
      )}
      {duration != null && duration > 0 && (
        <span className="absolute end-[0.25em] bottom-[0.25em] rounded-sm bg-black/75 px-[0.4em] py-[0.1em] font-semibold text-white tabular-nums">
          {formatDuration(duration)}
        </span>
      )}
    </div>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export { Thumbnail, thumbnailVariants };
export type { ThumbnailProps };
