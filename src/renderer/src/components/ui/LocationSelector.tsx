import { useActiveExportSettings } from '@renderer/hooks/useActiveExportSettings';
import { formatFileName, downloadDirectory } from '@shared/fileNaming';
import type { QueueItem } from '@shared/types';
import {
  buildOutputPath,
  getEditableSavePathParts,
  getStoredSavePathParts,
  replaceOutputBasename,
  replaceOutputExtension,
  resetOutputBasename,
  sanitizeOutputFilename
} from '@renderer/lib/outputPath';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { Field } from './Field';
import { Icon } from './Icon';
import { InputGroupInput, InputGroupText } from './InputGroup';

function FolderPath({ path }: { path: string }): React.JSX.Element {
  const directory = path.replace(/[\\/]+$/, '');
  const root = path.match(/^(?:[a-z]:)?[\\/]+/i)?.[0] ?? '';
  const folderStart = Math.max(directory.lastIndexOf('/'), directory.lastIndexOf('\\')) + 1;
  const split = Math.max(root.length, folderStart - 1);
  if (!folderStart) return <span className="truncate text-foreground">{path}</span>;

  return (
    <span dir="ltr" className="flex min-w-0 text-muted-foreground">
      <span className="shrink-0">{root}</span>
      <span className="flex min-w-0">
        <span className="truncate">{directory.slice(root.length, split)}</span>
        {/* If the final folder alone overflows, keep its end next to the visible root. */}
        <span dir="rtl" className="max-w-full shrink-0 truncate">
          <bdi dir="ltr">
            {directory.slice(split, folderStart)}
            <span className="text-foreground">{directory.slice(folderStart)}</span>
          </bdi>
        </span>
      </span>
    </span>
  );
}

export function LocationSelector({
  compact = false,
  activeDownload
}: {
  compact?: boolean;
  activeDownload?: QueueItem;
}): React.JSX.Element {
  const { t } = useTranslation();
  const active = useActiveExportSettings();
  const { updateExportSettings } = active;
  const { metadata, exportSettings } = activeDownload ?? active;
  const downloadedPath = activeDownload ? undefined : active.downloadedPath;
  const settings = useSettingsStore(
    (state) => activeDownload?.settings ?? active.settings ?? state.settings
  );
  const chooseOutputPath = useSettingsStore((state) => state.chooseOutputPath);
  const [draft, setDraft] = useState<{ sourcePath: string; value: string } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const mounted = useRef(true);
  const disabled =
    !!activeDownload || active.readOnly || metadata == null || Boolean(downloadedPath);
  const playlist = Boolean(metadata?.playlist);
  const parts = downloadedPath
    ? getStoredSavePathParts(downloadedPath)
    : getEditableSavePathParts(
        exportSettings.savePath,
        exportSettings.outputFormat,
        !playlist && Boolean(settings?.createFolderPerDownload)
      );
  const basename = draft?.sourcePath === exportSettings.savePath ? draft?.value : undefined;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const commitBasename = (value: string): void => {
    setDraft(null);
    if (disabled || !exportSettings.savePath || !parts) return;
    const next = sanitizeOutputFilename(value, parts.basename);
    if (next !== parts.basename) {
      void updateExportSettings({ savePath: replaceOutputBasename(exportSettings.savePath, next) });
    }
  };

  const resetBasename = (): void => {
    if (disabled || !metadata || !settings) return;
    const stem = formatFileName(settings.fileNameTemplate ?? '{title}', metadata, exportSettings);
    const savePath = exportSettings.savePath
      ? replaceOutputExtension(
          resetOutputBasename(exportSettings.savePath, stem),
          exportSettings.outputFormat
        )
      : buildOutputPath(downloadDirectory(settings), stem, exportSettings.outputFormat);
    setDraft(null);
    void updateExportSettings({ savePath });
  };

  const handleLocationClick = async (): Promise<void> => {
    if (downloadedPath) {
      await window.cosmo.shell.openPath({ path: downloadedPath });
      return;
    }
    if (disabled || !metadata || choosing) return;
    setChoosing(true);
    try {
      const savePath = await chooseOutputPath({
        title: formatFileName(settings?.fileNameTemplate ?? '{title}', metadata, exportSettings),
        directoryOnly: playlist,
        outputFormat: exportSettings.outputFormat,
        currentPath: exportSettings.savePath
      });
      if (savePath && mounted.current) {
        setDraft(null);
        await updateExportSettings({ savePath });
      }
    } finally {
      if (mounted.current) setChoosing(false);
    }
  };

  const label = t(downloadedPath ? 'exportSettings.openLocation' : 'exportSettings.chooseLocation');
  const locationButton = {
    'aria-label': label,
    disabled: disabled && !downloadedPath,
    loading: choosing,
    onClick: () => void handleLocationClick()
  };
  if (compact) {
    const directory = parts?.leadingPath || (settings && downloadDirectory(settings)) || undefined;
    return (
      <Button
        {...locationButton}
        type="button"
        variant="outline"
        size="icon-sm"
        icon="folder"
        aria-description={directory}
        tooltip={
          <span className="flex min-w-0 flex-col gap-0.5">
            {label}
            {directory && (
              <span dir="ltr" className="line-clamp-4 break-all text-muted-foreground">
                {directory}
              </span>
            )}
          </span>
        }
      />
    );
  }
  return (
    <Field
      aria-label={t('exportSettings.savePath')}
      className={`grid h-10 min-w-0 gap-0 overflow-hidden rounded-md border ${playlist ? 'grid-cols-1' : 'grid-cols-2'}`}
    >
      <Button
        {...locationButton}
        type="button"
        variant="ghost"
        tooltip={parts?.leadingPath && <span className="break-all">{parts.leadingPath}</span>}
        className="h-full min-w-0 justify-start rounded-none border-0 border-e only:border-e-0 border-inherit! bg-foreground/5 px-3 hover:bg-foreground/15 focus-visible:ring-inset disabled:opacity-100"
      >
        <Icon name="folderOpen" className="shrink-0 opacity-50" />
        {parts?.leadingPath ? (
          <FolderPath path={parts.leadingPath} />
        ) : (
          <span className="truncate text-muted-foreground">{t('exportSettings.noSavePath')}</span>
        )}
      </Button>
      {!playlist && (
        <div className="flex min-w-0 items-center bg-foreground/5 bg-clip-padding has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring/50">
          <Button
            type="button"
            icon="reload"
            variant="ghost"
            size="icon-sm"
            className="mx-1 shrink-0"
            aria-label={t('exportSettings.resetFileName')}
            tooltip={t('exportSettings.resetFileName')}
            disabled={disabled || choosing || !settings}
            onClick={resetBasename}
          />
          <InputGroupInput
            aria-label={t('exportSettings.fileName')}
            placeholder={t('exportSettings.fileNamePlaceholder')}
            value={basename ?? parts?.basename ?? ''}
            disabled={disabled || choosing || !exportSettings.savePath}
            className="h-full min-w-0 px-1"
            onChange={(event) => {
              if (exportSettings.savePath) {
                setDraft({ sourcePath: exportSettings.savePath, value: event.currentTarget.value });
              }
            }}
            onBlur={(event) => commitBasename(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
          <InputGroupText className="shrink-0 px-3">{parts?.trailingSuffix}</InputGroupText>
        </div>
      )}
    </Field>
  );
}
