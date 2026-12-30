import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore } from '@renderer/stores/uiStore';
import { DEFAULT_EXPORT_SETTINGS } from '../../../../../../shared/defaults';
import { formatFileName } from '../../../../../../shared/fileNaming';
import type { VideoMetadata } from '../../../../../../shared/types';
import { videoPresets, audioPresets } from '../../lib/exportPresets';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { Label } from '../../ui/Label';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import {
  NumberInput,
  PreferenceLabel,
  PreferenceRow,
  PreferenceSelect,
  PreferenceSwitch,
  Section
} from './Controls';

const tokens = [
  'title',
  'uploader',
  'platform',
  'resolution',
  'format',
  'date',
  'id',
  'playlist',
  'index'
] as const;
const sample: VideoMetadata = {
  requestId: 'demo',
  title: 'Orbit',
  uploader: 'Cosmo',
  platform: 'YouTube',
  playlistTitle: 'Space',
  playlistIndex: 3,
  uploadDate: '20260915',
  url: 'https://example.org/watch?v=abc123',
  maxResolution: 1080,
  containers: [],
  videoCodecs: [],
  audioCodecs: [],
  fpsOptions: [],
  formats: []
};

function FileNamePreference(): React.JSX.Element {
  const { t } = useTranslation();
  const template = useSettingsStore((state) => state.settings?.fileNameTemplate ?? '{title}');
  const update = useSettingsStore((state) => state.update);
  const [draft, setDraft] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const value = draft ?? template;
  const preview = formatFileName(value, sample, { ...DEFAULT_EXPORT_SETTINGS, resolution: 1080 });

  function insert(token: string): void {
    const element = input.current;
    if (!element) return;
    const start = element.selectionStart ?? value.length;
    const end = element.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    if (next.length > element.maxLength) return;
    setDraft(next);
    element.focus();
    requestAnimationFrame(() =>
      element.setSelectionRange(start + token.length, start + token.length)
    );
  }

  return (
    <PreferenceRow>
      <PreferenceLabel name="fileNameTemplate" />
      <Popover
        open={draft !== undefined}
        onOpenChange={(open) => setDraft(open ? template : undefined)}
      >
        <PopoverTrigger asChild>
          <Button
            id="fileNameTemplate"
            aria-label={t('preferences.fileNameTemplate')}
            variant="outline"
            className="ms-auto h-9 w-56 border-input font-normal [&>[data-slot=button-content]]:w-full"
          >
            <span className="min-w-0 flex-1 truncate text-start">{template}</span>
            <Icon name="chevronDown" className="size-4 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={t('preferences.fileNameTemplate')}
          className="w-96 max-w-[calc(100vw-2rem)] rounded-md bg-popover/95 p-3 text-sm backdrop-blur-xl"
        >
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!value.trim()) return;
              if (template !== value.trim()) void update({ fileNameTemplate: value.trim() });
              setDraft(undefined);
            }}
          >
            <Label htmlFor="naming-template">{t('preferences.fileNameTemplate')}</Label>
            <Input
              ref={input}
              id="naming-template"
              value={value}
              maxLength={240}
              className="h-9"
              onChange={(event) => setDraft(event.currentTarget.value)}
            />
            <div className="flex flex-wrap gap-1">
              {tokens.map((token) => (
                <Button
                  type="button"
                  key={token}
                  size="xs"
                  variant="outline"
                  label={t(`preferences.tokens.${token}`)}
                  tooltip={`{${token}}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insert(`{${token}}`)}
                />
              ))}
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t('preferences.fileNamePreview')}</p>
              <p aria-live="polite" className="truncate" title={preview + '.mp4'}>
                {preview}.mp4
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                label={t('actions.cancel')}
                onClick={() => setDraft(undefined)}
              />
              <Button
                type="submit"
                size="sm"
                label={t('exportPresets.save')}
                disabled={!value.trim()}
              />
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </PreferenceRow>
  );
}

export function DownloadPreferences(): React.JSX.Element {
  const { t } = useTranslation();
  const presets = useUiStore((state) => state.exportPreferences?.presets);
  return (
    <Section name="downloads">
      <FileNamePreference />
      <PreferenceSwitch name="rememberLastDownloadLocation" />
      <PreferenceSelect
        name="defaultExportPreset"
        options={[
          { value: 'last', label: t('preferences.lastExportSettings') },
          ...[...videoPresets, ...audioPresets].map(({ id }) => ({
            value: id,
            label: t(`exportPresets.builtIn.${id}.label`)
          })),
          ...(presets ?? []).map(({ id, label }) => ({ value: id, label }))
        ]}
      />
      <PreferenceSwitch name="createFolderPerDownload" />
      <PreferenceRow>
        <PreferenceLabel name="speedLimitMbps" />
        <NumberInput name="speedLimitMbps" min={0} max={10000} step={0.1} unit="MB/s" />
      </PreferenceRow>
      <PreferenceRow>
        <PreferenceLabel name="simultaneousDownloads" />
        <NumberInput name="simultaneousDownloads" max={5} />
      </PreferenceRow>
      <PreferenceRow>
        <PreferenceLabel name="retryFailedDownloads" />
        <NumberInput name="retryFailedDownloads" min={0} max={5} />
      </PreferenceRow>
      <PreferenceSwitch name="preventSleep" />
    </Section>
  );
}
