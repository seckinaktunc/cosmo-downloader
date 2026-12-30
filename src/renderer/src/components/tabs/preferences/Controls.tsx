import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { cn } from '@renderer/lib/utils';
import { createDefaultSettings } from '@shared/defaults';
import type { AppSettings, PreferencesSection } from '@shared/types';
import { Button } from '../../ui/Button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../ui/Collapsible';
import { DropdownSelect, type DropdownOption } from '../../ui/DropdownSelect';
import { Icon } from '../../ui/Icon';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '../../ui/InputGroup';
import { Label } from '../../ui/Label';
import { Slider } from '../../ui/Slider';
import { Switch } from '../../ui/Switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/Tooltip';

const defaults = createDefaultSettings('');
type SettingKey<T> = {
  [K in keyof AppSettings]-?: NonNullable<AppSettings[K]> extends T ? K : never;
}[keyof AppSettings];

export function Section({
  name,
  children
}: {
  name: PreferencesSection;
  children: ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const expanded = useSettingsStore((state) => state.settings?.preferencesSectionsExpanded);
  const update = useSettingsStore((state) => state.update);
  return (
    <Collapsible
      open={expanded?.[name] ?? true}
      onOpenChange={(open) => {
        if (expanded) void update({ preferencesSectionsExpanded: { ...expanded, [name]: open } });
      }}
    >
      <CollapsibleTrigger asChild>
        <Button
          variant="secondary"
          className="group/section w-full justify-start bg-foreground/5 px-2 text-muted-foreground"
        >
          <Icon
            name="chevronDown"
            className="size-4 group-data-[state=closed]/section:-rotate-90 motion-safe:transition-transform"
          />
          {t(`preferences.sections.${name}`)}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent
        data-slot="preference-tree"
        className="relative flex flex-col pb-1 [--branch-tone:20%] has-[>button:hover]:[--branch-tone:45%]"
      >
        <CollapsibleTrigger
          className="absolute inset-y-0 start-0 z-10 w-10 cursor-pointer"
          tabIndex={-1}
          aria-label={t(`preferences.sections.${name}`)}
        />
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

export function PreferenceRow({ className, ...props }: ComponentProps<'div'>): React.JSX.Element {
  return (
    <div
      data-slot="preference-row"
      className={cn(
        'relative ms-4 mt-4 flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2 ps-8',
        // Both strokes inherit one opaque color so their rounded junction stays uniform.
        'border-[color:color-mix(in_srgb,var(--foreground)_var(--branch-tone),var(--background))]',
        'before:pointer-events-none before:absolute before:-top-4 before:start-0 before:bottom-1/2 before:w-5 before:rounded-es-lg before:border-s before:border-b before:border-inherit',
        'after:pointer-events-none after:absolute after:top-[calc(50%-var(--radius-lg))] after:start-0 after:bottom-0 after:border-s after:border-inherit last:after:hidden',
        className
      )}
      {...props}
    />
  );
}

function Help({ text }: { text: string }): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={text}
          className="shrink-0 cursor-help rounded-full text-muted-foreground hover:text-foreground"
        >
          <Icon name="info" className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

export function PreferenceLabel({
  name,
  id = name
}: {
  name: string;
  id?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const help = t(`preferences.${name}Description`, { defaultValue: '' });
  return (
    <div className="flex items-center gap-1.5">
      <Label htmlFor={id} className="cursor-pointer">
        {t(`preferences.${name}`)}
      </Label>
      {help && <Help text={help} />}
    </div>
  );
}

const switchLabels: Partial<Record<SettingKey<boolean>, string>> = {
  automaticUpdates: 'checkOnLaunch',
  ambientLightEnabled: 'ambientLight',
  clipboardPrefetchEnabled: 'clipboardPrefetch'
};

export function PreferenceSwitch({
  name,
  disabled
}: {
  name: SettingKey<boolean>;
  disabled?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const checked = useSettingsStore((state) => state.settings?.[name]);
  const update = useSettingsStore((state) => state.update);
  const restart = useSettingsStore(
    (state) => name === 'hardwareAcceleration' && state.restartRequired
  );
  const label = switchLabels[name] ?? name;
  return (
    <PreferenceRow>
      <div className="min-w-0 flex-1">
        <PreferenceLabel name={label} id={name} />
        {restart && (
          <p
            role="status"
            className="mt-1 flex items-center gap-1 text-xs text-foreground dark:text-primary"
          >
            <Icon name="warning" className="size-3.5 text-primary" />
            {t('preferences.restartRequired')}
          </p>
        )}
      </div>
      <Switch
        id={name}
        size="lg"
        disabled={disabled}
        checked={checked ?? defaults[name] ?? false}
        onCheckedChange={(value) => void update({ [name]: value })}
      />
    </PreferenceRow>
  );
}

type Choice<T> = Omit<DropdownOption, 'value'> & { value: T };
export function PreferenceSelect<K extends SettingKey<string | number>>({
  name,
  options,
  id = name,
  label = name,
  placeholder
}: {
  name: K;
  options: readonly Choice<NonNullable<AppSettings[K]>>[];
  id?: string;
  label?: string;
  placeholder?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const value = useSettingsStore((state) => state.settings?.[name]);
  const update = useSettingsStore((state) => state.update);
  const current =
    options.find((option) => option.value === value)?.value ??
    (placeholder ? value : defaults[name]);
  return (
    <PreferenceRow>
      <PreferenceLabel name={label} id={id} />
      <DropdownSelect
        id={id}
        className="ms-auto h-9 w-56"
        aria-label={t(`preferences.${label}`)}
        placeholder={placeholder}
        value={String(current)}
        options={options.map((option) => ({ ...option, value: String(option.value) }))}
        onValueChange={(selected) => {
          const match = options.find((option) => String(option.value) === selected);
          if (match) void update({ [name]: match.value });
        }}
      />
    </PreferenceRow>
  );
}

export function NumberInput({
  name,
  min = 1,
  max,
  step = 1,
  unit,
  disabled
}: {
  name: SettingKey<number>;
  min?: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
}): React.JSX.Element {
  const value = useSettingsStore((state) => state.settings?.[name]) ?? defaults[name] ?? min;
  const update = useSettingsStore((state) => state.update);
  return (
    <InputGroup
      className={cn('h-9 shrink-0', unit ? 'w-28' : 'w-20', name === 'speedLimitMbps' && 'w-36')}
    >
      <InputGroupInput
        key={value}
        id={name}
        type="number"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        defaultValue={value}
        className="h-full tabular-nums"
        onBlur={({ currentTarget: input }) => {
          const parsed = input.valueAsNumber;
          const scale = 1 / step;
          const next = Number.isFinite(parsed)
            ? Math.min(max, Math.max(min, Math.round(parsed * scale) / scale))
            : value;
          input.value = String(next);
          if (next !== value) {
            void update({ [name]: next }).finally(() => {
              if (name === 'historyLimitItems' && input.isConnected && input.value === String(next))
                input.value = String(
                  useSettingsStore.getState().settings?.historyLimitItems ?? value
                );
            });
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.currentTarget.value = String(value);
          if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
        }}
      />
      {unit && (
        <InputGroupAddon align="inline-end">
          <InputGroupText className="text-xs">{unit}</InputGroupText>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

export function PercentageSlider({
  name,
  max,
  disabled
}: {
  name: 'ambientLightIntensity' | 'windowTransparency';
  max: number;
  disabled?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const value = useSettingsStore((state) => state.settings?.[name]) ?? defaults[name] ?? 0;
  const update = useSettingsStore((state) => state.update);
  const [draft, setDraft] = useState<number>();
  const revision = useRef(0);
  const percent = draft ?? value;

  // Preview over the persisted root value without writing settings on every pointer move.
  useLayoutEffect(() => {
    if (draft == null) return;
    const ambient = name === 'ambientLightIntensity';
    const variable = ambient ? '--ambient-opacity' : '--window-opacity';
    document.body.style.setProperty(variable, `${ambient ? draft : 100 - draft}%`);
    return () => {
      document.body.style.removeProperty(variable);
    };
  }, [draft, name]);

  async function commit(next: number): Promise<void> {
    const sequence = ++revision.current;
    try {
      await update({ [name]: next });
    } finally {
      if (revision.current === sequence)
        setDraft((current) => (current === next ? undefined : current));
    }
  }

  return (
    <PreferenceRow>
      <PreferenceLabel name={name} />
      <div className="ms-auto flex w-56 items-center gap-3">
        <Slider
          id={name}
          thumbLabels={[t(`preferences.${name}`)]}
          thumbValueTexts={[`${percent}%`]}
          min={0}
          max={max}
          disabled={disabled}
          value={[percent]}
          onValueChange={([next]) => setDraft(next === value ? undefined : next)}
          onValueCommit={([next]) => void commit(next)}
          onPointerCancel={() => setDraft(undefined)}
          className="focus-within:[&_[role=slider]]:ring-2 focus-within:[&_[role=slider]]:ring-ring"
        />
        <span className="w-10 shrink-0 text-end text-sm tabular-nums">{percent}%</span>
      </div>
    </PreferenceRow>
  );
}
