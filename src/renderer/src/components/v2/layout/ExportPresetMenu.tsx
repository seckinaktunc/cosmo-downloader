import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@renderer/lib/utils';
import { useUiStore } from '@renderer/stores/uiStore';
import { useExportOptions } from '@renderer/v2/useExportOptions';
import { updateExportPreferences } from '@renderer/v2/exportPreferences';
import {
  sameExportOptions,
  type ExportOptions,
  type ExportPreset
} from '../../../../../shared/exportPreferences';
import { audioPresets, videoPresets } from '../lib/exportPresets';
import { Button } from '../ui/Button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/Collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../ui/DropdownMenu';
import { Icon } from '../ui/Icon';
import { Input } from '../ui/Input';
import { Popover, PopoverAnchor, PopoverContent } from '../ui/Popover';

const groups = ['video', 'audio', 'custom'] as const;

function describePreset(options: ExportOptions): string {
  const {
    outputFormat,
    resolution,
    frameRate,
    videoCodec,
    audioCodec,
    audioBitrate,
    videoBitrate
  } = options;
  return [
    outputFormat.toUpperCase(),
    resolution !== 'auto' && `${resolution}p`,
    frameRate !== 'auto' && `${frameRate} fps`,
    videoCodec !== 'auto' && videoCodec.toUpperCase(),
    videoBitrate !== 'auto' && `${videoBitrate} Mbps`,
    audioCodec !== 'auto' && audioCodec.toUpperCase(),
    audioBitrate !== 'auto' && `${audioBitrate} kbps`
  ]
    .filter(Boolean)
    .join(' · ');
}

function PresetNameForm({
  presets,
  onCancel,
  onSave
}: {
  presets: ExportPreset[];
  onCancel: () => void;
  onSave: (label: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const label = name.trim();
  const duplicate = presets.some((preset) => preset.label.toLowerCase() === label.toLowerCase());

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (label && !duplicate) onSave(label);
      }}
    >
      <label className="block space-y-2 text-sm font-medium">
        <span>{t('exportPresets.name')}</span>
        <Input
          value={name}
          maxLength={64}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={duplicate}
          className="h-9"
        />
      </label>
      {duplicate && (
        <p role="alert" className="text-xs text-destructive">
          {t('exportPresets.duplicate')}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {t('actions.cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={!label || duplicate}>
          {t('exportPresets.save')}
        </Button>
      </div>
    </form>
  );
}

export function ExportPresetMenu({
  compactTrigger
}: {
  compactTrigger?: {
    icon: 'music' | 'video';
    description: string;
    disabled: boolean;
  };
}): React.JSX.Element {
  const { t } = useTranslation();
  const compact = !!compactTrigger;
  const { editable, metadata, selectedOptions, changeOptions } = useExportOptions();
  const preferences = useUiStore((state) => state.exportPreferences);
  const saveFailed = useUiStore((state) => state.exportPreferencesError);
  const [expanded, setExpanded] = useState({ video: true, audio: true, custom: true });
  const [saving, setSaving] = useState<ExportOptions | null>(null);
  const pendingSave = useRef<ExportOptions | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const saveItem = useRef<HTMLDivElement>(null);
  const presets = preferences?.presets ?? [];

  function save(label: string): void {
    if (!saving) return;
    const preset = { id: crypto.randomUUID(), label, settings: saving };
    updateExportPreferences({ presets: [...presets, preset] });
    setSaving(null);
  }

  function presetItem(
    preset: ExportPreset,
    description: string,
    custom: boolean
  ): React.JSX.Element {
    const matches = sameExportOptions(preset.settings, selectedOptions);
    return (
      <div key={preset.id} className="group/preset relative">
        <DropdownMenuItem
          textValue={preset.label}
          disabled={!!metadata && !editable}
          className={cn('min-h-9 gap-2.5', (matches || custom) && 'pe-8')}
          onSelect={() => {
            if (!compact) useUiStore.getState().setActiveContent('exportSettings');
            changeOptions(preset.settings);
          }}
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="block font-medium">{preset.label}</span>
            <span className="block text-xs text-muted-foreground">{description}</span>
          </span>
          {matches && (
            <Icon
              name="check"
              className={cn(
                'absolute end-2 size-4',
                custom && 'group-hover/preset:hidden group-focus-within/preset:hidden'
              )}
            />
          )}
        </DropdownMenuItem>
        {custom && (
          <DropdownMenuItem
            aria-label={t('exportPresets.remove', { name: preset.label })}
            variant="destructive"
            className="absolute end-0.5 top-1/2 size-7 -translate-y-1/2 justify-center opacity-0 group-hover/preset:opacity-100 group-focus-within/preset:opacity-100"
            onSelect={(event) => {
              event.preventDefault();
              saveItem.current?.focus({ preventScroll: true });
              updateExportPreferences({ presets: presets.filter((item) => item.id !== preset.id) });
            }}
          >
            <Icon name="close" />
          </DropdownMenuItem>
        )}
      </div>
    );
  }

  return (
    <Popover
      open={!!saving}
      onOpenChange={(open) => {
        if (!open) setSaving(null);
      }}
    >
      <DropdownMenu modal={false}>
        <PopoverAnchor asChild>
          <DropdownMenuTrigger asChild>
            <Button
              ref={trigger}
              type="button"
              variant={compact ? 'outline' : 'ghost'}
              size="icon-sm"
              icon={compactTrigger?.icon ?? 'chevronDown'}
              aria-label={t('exportPresets.title')}
              aria-description={compactTrigger?.description}
              disabled={compactTrigger?.disabled || !preferences}
              className={compact ? undefined : 'absolute inset-e-2 top-1/2 -translate-y-1/2'}
              tooltip={
                compactTrigger ? (
                  <>
                    {t('exportPresets.title')}
                    <span className="text-muted-foreground">{compactTrigger.description}</span>
                  </>
                ) : (
                  t('exportPresets.tooltip')
                )
              }
            />
          </DropdownMenuTrigger>
        </PopoverAnchor>
        <DropdownMenuContent
          side={compact ? 'left' : 'bottom'}
          align={compact ? 'center' : 'end'}
          sideOffset={10}
          collisionPadding={8}
          className="w-56 border bg-popover/95 text-sm backdrop-blur-xl [scrollbar-width:thin]"
          onCloseAutoFocus={(event) => {
            // Open the name field after the menu releases focus so it stays open.
            if (!pendingSave.current) return;
            event.preventDefault();
            setSaving(pendingSave.current);
            pendingSave.current = null;
          }}
        >
          {saveFailed && (
            <p role="alert" className="p-2 text-xs text-destructive">
              {t('exportPresets.saveFailed')}
            </p>
          )}
          {groups.map((group, index) => (
            <DropdownMenuGroup key={group} aria-label={t(`exportPresets.${group}`)}>
              {index > 0 && <DropdownMenuSeparator />}
              <Collapsible
                open={expanded[group]}
                onOpenChange={(open) => setExpanded((current) => ({ ...current, [group]: open }))}
              >
                <CollapsibleTrigger asChild>
                  <DropdownMenuItem
                    className="h-8 justify-between text-xs font-medium text-muted-foreground"
                    onSelect={(event) => event.preventDefault()}
                  >
                    {t(`exportPresets.${group}`)}
                    <Icon
                      name="chevronDown"
                      className={cn(
                        'size-3.5 transition-transform',
                        !expanded[group] && '-rotate-90'
                      )}
                    />
                  </DropdownMenuItem>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {group === 'custom' ? (
                    <>
                      {presets.map((preset) =>
                        presetItem(preset, describePreset(preset.settings), true)
                      )}
                      <DropdownMenuItem
                        ref={saveItem}
                        className="h-9 gap-2.5"
                        onSelect={() => {
                          pendingSave.current = selectedOptions;
                        }}
                      >
                        <Icon name="add" />
                        {t('exportPresets.new')}
                      </DropdownMenuItem>
                    </>
                  ) : (
                    (group === 'video' ? videoPresets : audioPresets).map((preset) => {
                      const key = `exportPresets.builtIn.${preset.id}`;
                      return presetItem(
                        { ...preset, label: t(`${key}.label`) },
                        t(`${key}.description`),
                        false
                      );
                    })
                  )}
                </CollapsibleContent>
              </Collapsible>
            </DropdownMenuGroup>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent
        aria-label={t('exportPresets.new')}
        side={compact ? 'left' : 'bottom'}
        align={compact ? 'center' : 'end'}
        collisionPadding={compact ? 8 : 0}
        sideOffset={10}
        className={cn(
          'w-64 rounded-md bg-popover/95 p-3 backdrop-blur-xl',
          compact &&
            'max-h-(--radix-popover-content-available-height) overflow-y-auto [scrollbar-width:thin]'
        )}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          trigger.current?.focus();
        }}
      >
        <PresetNameForm presets={presets} onSave={save} onCancel={() => setSaving(null)} />
      </PopoverContent>
    </Popover>
  );
}
