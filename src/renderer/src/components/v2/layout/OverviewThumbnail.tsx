import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VideoMetadata } from '../../../../../shared/types';
import { Button } from '../ui/Button';
import { Thumbnail } from '../ui/Thumbnail';

const actions = [
  { method: 'download', icon: 'download', label: 'download', success: 'saved' },
  { method: 'copyImage', icon: 'copy', label: 'copyImage', success: 'copied' },
  { method: 'openExternal', icon: 'external', label: 'openBrowser', success: 'opened' }
] as const;

type ThumbnailMethod = (typeof actions)[number]['method'];

export function OverviewThumbnail({ metadata }: { metadata: VideoMetadata }): React.JSX.Element {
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
    <div className="group/thumbnail relative aspect-video max-h-[45%] w-full shrink-0 border-b">
      <Thumbnail
        src={thumbnail}
        title={title}
        duration={duration}
        className="size-full rounded-none border-none [&_img]:object-contain"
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
    </div>
  );
}
