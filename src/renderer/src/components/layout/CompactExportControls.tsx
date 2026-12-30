import { useTranslation } from 'react-i18next';
import { isAudioOnlyFormat } from '@shared/formatOptions';
import { useExportOptions } from '@renderer/hooks/useExportOptions';
import { useSummaryMedia } from '@renderer/hooks/useSummaryMedia';
import { LocationSelector } from '../ui/LocationSelector';
import { Separator } from '../ui/Separator';
import { ExportPresetMenu } from './ExportPresetMenu';

export function CompactExportControls(): React.JSX.Element {
  const { t } = useTranslation();
  const media = useSummaryMedia();
  const active = useExportOptions();
  // The bottom bar follows the live transfer even when the editor is on another item.
  const download = media.source === 'queue' && media.active ? media.item : undefined;
  const { outputFormat, resolution, audioBitrate } = (download ?? active).exportSettings;
  const audio = isAudioOnlyFormat(outputFormat);
  const quality = audio ? audioBitrate : resolution;
  const qualityLabel =
    quality === 'auto' ? t('exportSettings.auto') : `${quality}${audio ? ' kbps' : 'p'}`;
  const { target, metadata, readOnly, downloadedPath } = active;

  return (
    <div
      key={JSON.stringify([download?.id, target, metadata?.requestId, readOnly, downloadedPath])}
      className="grid grid-rows-[1fr_auto_1fr] border-e [&>button]:w-full [&>button:disabled]:pointer-events-auto [&>button:disabled]:cursor-default"
    >
      <ExportPresetMenu
        compactTrigger={{
          disabled: !!download || (!!metadata && readOnly),
          icon: audio ? 'music' : 'video',
          description: `${outputFormat.toUpperCase()} · ${qualityLabel}`
        }}
      />
      <Separator />
      <LocationSelector compact activeDownload={download} />
    </div>
  );
}
