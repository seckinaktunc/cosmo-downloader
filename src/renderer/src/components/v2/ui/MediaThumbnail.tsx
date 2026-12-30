import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@renderer/lib/utils';
import type { VideoMetadata } from '../../../../../shared/types';
import { Button } from './Button';
import { Thumbnail } from './Thumbnail';

const actions = [
  { method: 'download', icon: 'download', label: 'download', success: 'saved' },
  { method: 'copyImage', icon: 'copy', label: 'copyImage', success: 'copied' },
  { method: 'openExternal', icon: 'external', label: 'openBrowser', success: 'opened' }
] as const;

type ThumbnailMethod = (typeof actions)[number]['method'];

type MediaThumbnailProps = {
  metadata: VideoMetadata;
  className?: string;
  children?: ReactNode;
};

export function MediaThumbnail({
  metadata,
  className,
  children
}: MediaThumbnailProps): React.JSX.Element {
  const { t } = useTranslation();
  const [pending, setPending] = useState<ThumbnailMethod>();
  const [feedback, setFeedback] = useState<{ method: ThumbnailMethod; ok: boolean }>();
  const { thumbnail, title, duration } = metadata;

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 1600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function run(method: ThumbnailMethod): Promise<void> {
    if (!thumbnail || pending) return;
    setPending(method);
    setFeedback(undefined);
    try {
      const result = await window.cosmo.thumbnail[method]({ url: thumbnail, title });
      if (method === 'download' && result.ok && result.data === null) return;
      setFeedback({ method, ok: result.ok });
    } catch {
      setFeedback({ method, ok: false });
    } finally {
      setPending(undefined);
    }
  }

  return (
    <div className={cn('group/thumbnail relative aspect-video w-full shrink-0', className)}>
      <Thumbnail
        src={thumbnail}
        title={title}
        duration={duration}
        className="size-full rounded-none border-none"
      />
      {thumbnail && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1 bg-black/45 opacity-0 transition-opacity group-hover/thumbnail:pointer-events-auto group-hover/thumbnail:opacity-100 group-focus-within/thumbnail:pointer-events-auto group-focus-within/thumbnail:opacity-100">
          {actions.map(({ method, icon, label, success }) => {
            const result = feedback?.method === method ? feedback : undefined;
            return (
              <Button
                key={method}
                type="button"
                size="icon-lg"
                variant="ghost"
                className="bg-black/65 text-white hover:bg-black/85 hover:text-white"
                icon={result ? (result.ok ? 'check' : 'warning') : icon}
                aria-label={t(`thumbnail.${label}`)}
                tooltip={t(`thumbnail.${result ? (result.ok ? success : 'failed') : label}`)}
                loading={pending === method}
                onClick={() => void run(method)}
              />
            );
          })}
        </div>
      )}
      {children}
    </div>
  );
}
