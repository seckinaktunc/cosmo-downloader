import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertDialog } from 'radix-ui';
import { Button } from './Button';

type ConfirmClearButtonProps = {
  label: string;
  description: string;
  disabled?: boolean;
  onConfirm: () => Promise<void>;
  trigger?: ReactElement;
};

export function ConfirmClearButton({
  label,
  description,
  disabled,
  onConfirm,
  trigger
}: ConfirmClearButtonProps): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild disabled={disabled}>
        {trigger ?? (
          <Button
            variant="outline"
            size="icon-lg"
            icon="trash"
            aria-label={label}
            tooltip={label}
          />
        )}
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 w-[26rem] max-w-[95vw] -translate-x-1/2 -translate-y-1/2 space-y-3 rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-xl [-webkit-app-region:no-drag]">
          <AlertDialog.Title className="font-semibold">{label}</AlertDialog.Title>
          <AlertDialog.Description className="text-muted-foreground">
            {description}
          </AlertDialog.Description>
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="ghost" label={t('actions.cancel')} />
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button
                variant="destructive"
                label={label}
                disabled={disabled}
                onClick={() => void onConfirm()}
              />
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
