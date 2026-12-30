import { useEffect, useId, useRef } from 'react';
import { cn } from 'cn';
import { Field, FieldLabel, FieldTitle } from '@renderer/components/ui/Field';
import { DurationSlider } from '@renderer/components/ui/DurationSlider';
import { Icon, type IconName } from '@renderer/components/ui/Icon';
import { LocationSelector } from '@renderer/components/ui/LocationSelector';
import { RadioGroup, RadioGroupItem } from '@renderer/components/ui/RadioGroup';
import { SnapSlider } from '@renderer/components/ui/SnapSlider';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/Tooltip';
import { useTranslation } from 'react-i18next';
import {
  AUDIO_BITRATE_OPTIONS,
  AUDIO_CODECS,
  OUTPUT_FORMATS,
  VIDEO_BITRATE_OPTIONS,
  VIDEO_CODECS,
  isAudioOnlyFormat
} from '@shared/formatOptions';
import { getDisabledCodecOptions } from '@shared/exportCompatibility';
import { resolveVideoSelection } from '@shared/sourceFormats';
import type { ExportSettings as ExportSettingsValues } from '@shared/types';
import { useExportOptions } from '@renderer/hooks/useExportOptions';
import {
  getFrameRateOptions,
  getResolutionOptions,
  normalizeExportSettings
} from '@renderer/lib/exportSettings';

type ExportChoice<T extends string> = {
  value: T;
  label: string;
  icon: IconName;
  tooltip: string;
  disabled?: boolean;
  disabledReason?: string;
};

function ExportChoices<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  showLabel = true
}: {
  label: string;
  value: T;
  options: ExportChoice<T>[];
  onChange: (value: T) => void;
  disabled: boolean;
  showLabel?: boolean;
}): React.JSX.Element {
  const id = useId();
  const columns = showLabel ? 3 : 6;

  return (
    <Field className="min-w-0">
      {showLabel && <FieldTitle className="text-muted-foreground">{label}</FieldTitle>}
      <RadioGroup
        aria-label={label}
        value={value}
        onValueChange={(nextValue) => {
          const option = options.find((candidate) => candidate.value === nextValue);
          if (!disabled && option && !option.disabled) onChange(option.value);
        }}
        disabled={disabled}
        className={cn(
          'gap-0 overflow-hidden rounded-md border',
          showLabel ? 'grid-cols-3' : 'grid-cols-6'
        )}
        orientation="horizontal"
      >
        {options.map((option, index) => {
          const itemDisabled = disabled || option.disabled;
          return (
            <Tooltip key={option.value}>
              <TooltipTrigger asChild>
                <FieldLabel
                  htmlFor={`${id}-${option.value}`}
                  className={cn(
                    'h-16 min-w-0 justify-center rounded-none! border-0! border-inherit! bg-foreground/5 bg-clip-padding has-[:focus-visible]:ring-inset',
                    index % columns !== 0 && 'border-s!',
                    index >= columns && 'border-t!',
                    itemDisabled && 'cursor-not-allowed'
                  )}
                >
                  <Field
                    orientation="horizontal"
                    className={cn(
                      'justify-center leading-none',
                      itemDisabled && 'opacity-65 dark:opacity-40'
                    )}
                  >
                    <Icon name={option.icon} className="opacity-75 dark:opacity-50" />
                    {option.label}
                    <RadioGroupItem
                      value={option.value}
                      id={`${id}-${option.value}`}
                      aria-label={option.label}
                      disabled={itemDisabled}
                      className="sr-only!"
                    />
                  </Field>
                </FieldLabel>
              </TooltipTrigger>
              <TooltipContent className="flex-col gap-1 text-center">
                <p>{option.tooltip}</p>
                {option.disabledReason && (
                  <p className="font-medium text-destructive">{option.disabledReason}</p>
                )}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </RadioGroup>
    </Field>
  );
}

export function ExportSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const contentRef = useRef<HTMLElement>(null);
  const {
    target,
    metadata,
    exportSettings,
    downloadedPath,
    readOnly,
    updateExportSettings,
    changeOptions: updateSettings
  } = useExportOptions();
  const controlsDisabled = readOnly || metadata == null;
  const audioOnly = isAudioOnlyFormat(exportSettings.outputFormat);
  const resolutionOptions = getResolutionOptions(metadata, exportSettings.resolution);
  const frameRateOptions = getFrameRateOptions(
    metadata,
    exportSettings.resolution,
    exportSettings.frameRate
  );
  const disabledCodecs = getDisabledCodecOptions(exportSettings);

  // Manual slider edits save the displayed pair, including any reset to Auto.
  function changeVideoSelection(
    change: Partial<Pick<ExportSettingsValues, 'resolution' | 'frameRate'>>
  ): void {
    if (metadata?.playlist || metadata?.playlistEntry) updateSettings(change);
    else if (metadata)
      updateSettings(resolveVideoSelection(metadata, { ...exportSettings, ...change }));
  }

  useEffect(() => {
    const content = contentRef.current;
    const viewport = content?.closest('[role="tabpanel"]');
    if (!content || !viewport) return;

    // Measure the rows without the extra space above the location selector in taller windows.
    const rows = Array.from(content.children);
    let lastAppliedHeight = 0;
    const observer = new ResizeObserver(() => {
      const contentHeight = rows.reduce(
        (height, row) => height + row.getBoundingClientRect().height,
        0
      );
      const viewportHeight = viewport.getBoundingClientRect().height;
      if (!contentHeight || !viewportHeight) return;

      // Keep the space outside the tab and use the settings' natural height inside it.
      const minHeight = Math.ceil(window.innerHeight - viewportHeight + contentHeight);
      if (minHeight === lastAppliedHeight) return;
      // Retry measurements skipped during fullscreen or maximize when the viewport restores.
      void window.cosmo.window.setMinimumHeight(minHeight).then((result) => {
        if (result.ok && result.data) lastAppliedHeight = minHeight;
      });
    });

    for (const row of rows) observer.observe(row, { box: 'border-box' });
    observer.observe(viewport, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);

  // A failed automatic save rolls back to the same unnormalized values. Do
  // not submit the same correction on every render of that selection.
  const correction = useRef<{ target: typeof target; value: ExportSettingsValues } | null>(null);
  useEffect(() => {
    if (controlsDisabled) {
      correction.current = null;
      return;
    }
    const next = normalizeExportSettings(exportSettings, metadata);
    const keys = Object.keys(next) as Array<keyof ExportSettingsValues>;
    const prior = correction.current;
    if (prior && prior.target === target && keys.every((key) => prior.value[key] === next[key])) {
      return;
    }
    correction.current = null;
    if (keys.some((key) => next[key] !== exportSettings[key])) {
      correction.current = { target, value: next };
      void updateExportSettings(next);
    }
  }, [controlsDisabled, exportSettings, metadata, target, updateExportSettings]);

  const formatOptions = OUTPUT_FORMATS.map((format) => ({
    value: format,
    label: format,
    icon: (format === 'mp3' || format === 'wav' ? 'music' : 'video') as 'music' | 'video',
    tooltip: t(`exportSettings.formatDescriptions.${format}`)
  }));
  const incompatibleReason = t('exportSettings.compatibilityReasons.notAvailableWithFormat', {
    format: exportSettings.outputFormat.toUpperCase()
  });
  const videoCodecOptions = VIDEO_CODECS.map((codec) => ({
    value: codec,
    label: codec === 'auto' ? t('exportSettings.auto') : codec.toUpperCase(),
    icon: 'video' as const,
    tooltip: t(`exportSettings.videoCodecDescriptions.${codec}`),
    disabled: audioOnly || disabledCodecs.video.includes(codec),
    disabledReason: audioOnly
      ? t('exportSettings.compatibilityReasons.videoDisabledForAudioOnly')
      : disabledCodecs.video.includes(codec)
        ? incompatibleReason
        : undefined
  }));
  const audioCodecOptions = AUDIO_CODECS.map((codec) => ({
    value: codec,
    label: codec === 'auto' ? t('exportSettings.auto') : codec.toUpperCase(),
    icon: 'music' as const,
    tooltip: t(`exportSettings.audioCodecDescriptions.${codec}`),
    disabled: disabledCodecs.audio.includes(codec),
    disabledReason:
      audioOnly && codec !== 'auto'
        ? t('exportSettings.compatibilityReasons.audioCodecLockedByFormat', {
            format: exportSettings.outputFormat.toUpperCase()
          })
        : disabledCodecs.audio.includes(codec)
          ? incompatibleReason
          : undefined
  }));

  return (
    <section ref={contentRef} className="flex min-h-full min-w-0 flex-col divide-y text-foreground">
      <div className="p-3">
        <ExportChoices
          label={t('exportSettings.format')}
          value={exportSettings.outputFormat}
          options={formatOptions.map((option) => ({
            ...option,
            label: option.label.toUpperCase()
          }))}
          disabled={controlsDisabled}
          showLabel={false}
          onChange={(outputFormat) => updateSettings({ outputFormat })}
        />
      </div>
      <div className="p-3">
        <DurationSlider
          key={JSON.stringify([target, metadata?.requestId])}
          label={t('exportSettings.trim')}
          startLabel={t('exportSettings.trimStart')}
          endLabel={t('exportSettings.trimEnd')}
          value={{
            startSeconds: exportSettings.trimStartSeconds,
            endSeconds: exportSettings.trimEndSeconds
          }}
          max={metadata?.duration ?? 0}
          scrubPreview={metadata?.scrubPreview}
          disabled={controlsDisabled || !!metadata?.playlist}
          invalidLabel={t('exportSettings.trimInvalid')}
          onChange={({ startSeconds, endSeconds }) =>
            void updateExportSettings({
              trimStartSeconds: startSeconds,
              trimEndSeconds: endSeconds
            })
          }
        />
      </div>
      <div className="grid grid-cols-2 divide-x">
        <div className="min-w-0 p-3">
          <SnapSlider
            label={t('exportSettings.resolution')}
            value={exportSettings.resolution}
            options={resolutionOptions}
            disabled={controlsDisabled || audioOnly}
            formatLabel={(value) => (value === 'auto' ? t('exportSettings.auto') : `${value}p`)}
            onChange={(resolution) => changeVideoSelection({ resolution })}
          />
        </div>
        <div className="min-w-0 p-3">
          <SnapSlider
            label={t('exportSettings.frameRate')}
            value={exportSettings.frameRate}
            options={frameRateOptions}
            disabled={controlsDisabled || audioOnly}
            formatLabel={(value) =>
              value === 'auto' ? t('exportSettings.auto') : `${Number(value.toFixed(3))} fps`
            }
            onChange={(frameRate) => changeVideoSelection({ frameRate })}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 divide-x">
        <div className="min-w-0 p-3">
          <SnapSlider
            label={t('exportSettings.videoBitrate')}
            value={exportSettings.videoBitrate}
            options={VIDEO_BITRATE_OPTIONS}
            disabled={controlsDisabled || audioOnly}
            formatLabel={(value) => (value === 'auto' ? t('exportSettings.auto') : `${value} Mbps`)}
            onChange={(videoBitrate) => updateSettings({ videoBitrate })}
          />
        </div>
        <div className="min-w-0 p-3">
          <SnapSlider
            label={t('exportSettings.audioBitrate')}
            value={exportSettings.audioBitrate}
            options={AUDIO_BITRATE_OPTIONS}
            disabled={controlsDisabled}
            formatLabel={(value) => (value === 'auto' ? t('exportSettings.auto') : `${value} kbps`)}
            onChange={(audioBitrate) => updateSettings({ audioBitrate })}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 divide-x">
        <div className="min-w-0 p-3">
          <ExportChoices
            label={t('exportSettings.videoCodec')}
            value={exportSettings.videoCodec}
            options={videoCodecOptions}
            disabled={controlsDisabled}
            onChange={(videoCodec) => updateSettings({ videoCodec })}
          />
        </div>
        <div className="min-w-0 p-3">
          <ExportChoices
            label={t('exportSettings.audioCodec')}
            value={exportSettings.audioCodec}
            options={audioCodecOptions}
            disabled={controlsDisabled}
            onChange={(audioCodec) => updateSettings({ audioCodec })}
          />
        </div>
      </div>
      <div className="mt-auto p-3">
        <LocationSelector
          key={JSON.stringify([target, metadata?.requestId, readOnly, downloadedPath])}
        />
      </div>
    </section>
  );
}
