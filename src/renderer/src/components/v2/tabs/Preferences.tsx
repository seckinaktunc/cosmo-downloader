import { useTranslation } from 'react-i18next';
import { SUPPORTED_LOCALES } from '@renderer/i18n';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { DEFAULT_HISTORY_VISIBILITY } from '../../../../../shared/defaults';
import { SEARCH_PROVIDERS, type SearchProvider } from '../../../../../shared/search';
import type { CookieBrowser } from '../../../../../shared/types';
import { Checkbox } from '../ui/Checkbox';
import { Field, FieldLabel } from '../ui/Field';
import { Flag, type FlagName } from '../ui/Flag';
import { Icon } from '../ui/Icon';
import { Label } from '../ui/Label';
import { Logo } from '../ui/Logo';
import { RadioGroup, RadioGroupItem } from '../ui/RadioGroup';
import {
  Section,
  PreferenceSwitch,
  PreferenceRow,
  PreferenceSelect,
  PercentageSlider
} from './preferences/Controls';
import { DownloadPreferences } from './preferences/Downloads';
import {
  RecentSearchControls,
  HistoryControls,
  CacheControls,
  ResetPreferences
} from './preferences/Storage';
import { UpdateControls } from './preferences/UpdateControls';

function BrowserLogo({ id }: { id: CookieBrowser }): React.JSX.Element {
  if (id === 'none' || id === 'whale')
    return <Icon name={id === 'none' ? 'none' : 'browser'} className="size-4" />;
  return <Logo name={id === 'chromium' ? 'chrome' : id} className="size-4" />;
}

const flags: Record<(typeof SUPPORTED_LOCALES)[number]['value'], FlagName> = {
  en_US: 'us',
  tr_TR: 'tr',
  zh_CN: 'cn'
};

function GeneralPreferences(): React.JSX.Element {
  const { t } = useTranslation();
  const browsers = useSettingsStore((state) => state.cookieBrowsers);
  const selectedBrowser = useSettingsStore((state) => state.settings?.cookiesBrowser);
  return (
    <Section name="general">
      <PreferenceSelect
        name="interfaceLanguage"
        id="interface-language"
        label="language"
        options={SUPPORTED_LOCALES.map(({ value, label }) => ({
          value,
          label,
          icon: <Flag name={flags[value]} className="size-4 rounded-sm" />
        }))}
      />
      <PreferenceSelect
        name="cookiesBrowser"
        id="cookies-browser"
        placeholder={selectedBrowser}
        options={browsers.map(({ id, label }) => ({
          value: id,
          label: id === 'none' ? t('preferences.noBrowser') : label,
          icon: <BrowserLogo id={id} />
        }))}
      />
      <PreferenceSwitch name="launchAtStartup" />
      <PreferenceSwitch name="startMinimized" />
      <PreferenceSwitch name="closeToTray" />
    </Section>
  );
}

const themes = [
  { value: 'light', icon: 'sun' },
  { value: 'dark', icon: 'moon' },
  { value: 'system', icon: 'desktop' }
] as const;

function AppearancePreferences(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  return (
    <Section name="appearance">
      <PreferenceRow>
        <span className="text-sm font-medium">{t('preferences.theme')}</span>
        <RadioGroup
          aria-label={t('preferences.theme')}
          orientation="horizontal"
          className="ms-auto h-9 w-56 grid-cols-3 gap-0 overflow-hidden rounded-md border"
          value={settings?.theme ?? 'dark'}
          onValueChange={(value) => {
            const selected = themes.find((theme) => theme.value === value);
            if (selected) void update({ theme: selected.value });
          }}
        >
          {themes.map(({ value, icon }) => (
            <FieldLabel
              key={value}
              htmlFor={`theme-${value}`}
              className="min-w-0 justify-center rounded-none! border-0! border-inherit! bg-foreground/5 bg-clip-padding not-first:border-s! has-[:focus-visible]:ring-inset"
            >
              <Field orientation="horizontal" className="justify-center gap-1 p-0! leading-none">
                <Icon name={icon} className="size-3.5 shrink-0" aria-hidden="true" />
                {t(`preferences.themes.${value}`)}
                <RadioGroupItem id={`theme-${value}`} value={value} className="sr-only!" />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
      </PreferenceRow>
      <PreferenceSwitch name="ambientLightEnabled" />
      <PercentageSlider
        name="ambientLightIntensity"
        max={100}
        disabled={settings?.ambientLightEnabled === false}
      />
      <PercentageSlider name="windowTransparency" max={50} />
      <PreferenceSelect
        name="reduceMotion"
        options={[
          { value: 'system', label: t('preferences.themes.system') },
          { value: 'on', label: t('preferences.on') },
          { value: 'off', label: t('preferences.off') }
        ]}
      />
    </Section>
  );
}

function CheckboxRow<K extends string>({
  label,
  choices,
  values,
  disabled,
  onChange
}: {
  label: string;
  choices: Record<K, string>;
  values: Record<K, boolean>;
  disabled?: boolean;
  onChange: (values: Record<K, boolean>) => void;
}): React.JSX.Element {
  return (
    <PreferenceRow role="group" aria-label={label}>
      <span className="text-sm font-medium">{label}</span>
      <div className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-3">
        {(Object.keys(choices) as K[]).map((key) => (
          <Label className="cursor-pointer gap-1.5 font-normal" key={key}>
            <Checkbox
              className="cursor-pointer"
              checked={values[key]}
              disabled={disabled}
              onCheckedChange={(value) => onChange({ ...values, [key]: value === true })}
            />
            {choices[key]}
          </Label>
        ))}
      </div>
    </PreferenceRow>
  );
}

function AdvancedPreferences(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Section name="advanced">
      <PreferenceSwitch name="hardwareAcceleration" />
      <PreferenceSelect
        name="gpuVideoEncoding"
        options={[
          { value: 'auto', label: t('exportSettings.auto') },
          { value: 'cpu', label: t('preferences.cpuOnly') },
          { value: 'nvenc', label: 'NVIDIA NVENC' },
          { value: 'qsv', label: 'Intel Quick Sync' },
          { value: 'amf', label: 'AMD AMF' },
          { value: 'videotoolbox', label: 'Apple VideoToolbox' },
          { value: 'vaapi', label: 'VA-API' }
        ]}
      />
      <PreferenceSelect
        name="preferredVideoCodec"
        options={[
          { value: 'auto', label: t('exportSettings.auto') },
          { value: 'h264', label: 'H.264' },
          { value: 'h265', label: 'H.265' },
          { value: 'av1', label: 'AV1' },
          { value: 'vp9', label: 'VP9' }
        ]}
      />
      <CacheControls />
      <PreferenceSelect
        name="logRetentionDays"
        options={[
          { value: 0, label: t('preferences.never') },
          ...([1, 7, 30, 90] as const).map((value) => ({
            value,
            label: t('preferences.days', { count: value })
          }))
        ]}
      />
      <ResetPreferences />
    </Section>
  );
}

export function Preferences(): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  const error = useSettingsStore((state) => state.error);
  if (!settings)
    return <p className="p-3 text-muted-foreground">{error ?? t('preferences.loading')}</p>;
  const failed = t('history.status.failed');
  const cancelled = t('history.status.cancelled');
  return (
    <section className="flex h-full min-h-0 flex-col">
      <UpdateControls />
      {error && (
        <p role="alert" className="border-b p-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="scroll-fade-y min-h-0 flex-1 space-y-3 overflow-y-auto py-3 ps-3 pe-2 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]">
        <GeneralPreferences />
        <AppearancePreferences />
        <DownloadPreferences />
        <Section name="queue">
          <PreferenceSwitch name="removeCompletedItems" />
          <PreferenceSelect
            name="duplicateQueueItems"
            options={[
              { value: 'ask', label: t('preferences.ask') },
              { value: 'allow', label: t('preferences.allow') },
              { value: 'skip', label: t('preferences.skip') }
            ]}
          />
          <PreferenceSelect
            name="newItemsPosition"
            options={[
              { value: 'top', label: t('preferences.top') },
              { value: 'bottom', label: t('preferences.bottom') }
            ]}
          />
        </Section>
        <Section name="notifications">
          <PreferenceSwitch name="desktopNotifications" />
          <CheckboxRow
            label={t('preferences.notifyWhen')}
            choices={{ completed: t('history.status.completed'), failed, cancelled }}
            values={settings.notifyWhen ?? { completed: true, failed: true, cancelled: false }}
            disabled={settings.desktopNotifications === false}
            onChange={(notifyWhen) => void update({ notifyWhen })}
          />
          <PreferenceSwitch name="taskbarProgress" />
        </Section>
        <Section name="search">
          <PreferenceSelect
            name="defaultSearchPlatform"
            options={[
              {
                value: 'last',
                label: t('preferences.lastUsed'),
                icon: <Icon name="world" className="size-4" />
              },
              ...(Object.keys(SEARCH_PROVIDERS) as SearchProvider[]).map((value) => ({
                value,
                label: SEARCH_PROVIDERS[value],
                icon: <Logo name={value} className="size-4" />
              }))
            ]}
          />
          <PreferenceSwitch name="rememberRecentSearches" />
          <RecentSearchControls />
          <PreferenceSwitch name="clipboardPrefetchEnabled" />
          <PreferenceSwitch name="autoPasteLinks" />
        </Section>
        <Section name="history">
          <PreferenceSwitch name="recordHistory" />
          <CheckboxRow
            label={t('preferences.showInHistory')}
            choices={{
              downloaded: t('mediaSearch.downloaded'),
              fetched: t('history.status.fetched'),
              failed,
              cancelled
            }}
            values={settings.historyVisibility ?? DEFAULT_HISTORY_VISIBILITY}
            onChange={(historyVisibility) => void update({ historyVisibility })}
          />
          <HistoryControls />
          <PreferenceSelect
            name="historyRetentionDays"
            options={[
              { value: 0, label: t('preferences.never') },
              ...([7, 30, 90] as const).map((value) => ({
                value,
                label: t('preferences.days', { count: value })
              }))
            ]}
          />
        </Section>
        <Section name="updates">
          <PreferenceSwitch name="automaticUpdates" />
          <PreferenceSwitch name="autoUpdateEngine" disabled={!settings.automaticUpdates} />
        </Section>
        <AdvancedPreferences />
      </div>
    </section>
  );
}
