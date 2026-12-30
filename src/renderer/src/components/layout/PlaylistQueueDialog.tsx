import { useEffect } from 'react';
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { usePlaylistQueue } from '@renderer/lib/playlistQueue';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { Button } from '../ui/Button';

export function PlaylistQueueDialog(): React.JSX.Element | null {
  const { t } = useTranslation();
  const { review, result, error, dismiss, submit } = usePlaylistQueue();
  useEffect(() => {
    if (!result && !error) return;
    const timeout = window.setTimeout(dismiss, error ? 5000 : 2300);
    return () => window.clearTimeout(timeout);
  }, [result, error, dismiss]);

  useEffect(() => {
    const settings = useSettingsStore.getState();
    if (review && settings.settings?.compactMode) void settings.update({ compactMode: false });
  }, [review]);

  if (!review) {
    if (!result && !error) return null;
    return (
      <p
        role={error ? 'alert' : 'status'}
        className="pointer-events-none fixed start-1/2 top-16 z-50 max-w-md -translate-x-1/2 rounded-lg border bg-popover px-4 py-2 text-sm shadow-lg"
      >
        {error ?? t('playlist.result', result)}
      </p>
    );
  }

  const { available, duplicates, unavailable, start } = review;
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content className="[-webkit-app-region:no-drag] fixed start-1/2 top-1/2 z-50 w-[26rem] max-w-[95vw] -translate-x-1/2 -translate-y-1/2 space-y-3 rounded-lg border bg-popover p-4 text-sm shadow-xl">
          <Dialog.Title className="font-semibold">{t('playlist.review')}</Dialog.Title>
          <Dialog.Description className="text-muted-foreground">
            {duplicates > 0 && t('playlist.duplicates', { count: duplicates })}{' '}
            {unavailable > 0 && t('playlist.unavailableCount', { count: unavailable })}{' '}
            {available > 0 && t(start ? 'playlist.confirmStart' : 'playlist.confirmAdd')}
          </Dialog.Description>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" label={t('actions.cancel')} onClick={dismiss} />
            {duplicates > 0 && (
              <Button
                variant="outline"
                label={t('playlist.include')}
                onClick={() => void submit(review, true)}
              />
            )}
            {available > 0 && (available > duplicates || start) && (
              <Button
                label={t(duplicates ? 'playlist.skip' : 'playlist.addAvailable')}
                onClick={() => void submit(review, false)}
              />
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
