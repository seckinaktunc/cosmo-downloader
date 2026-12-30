import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SEARCH_PROVIDERS,
  getSearchProvider,
  isSearchProvider
} from '../../../../../shared/search';
import { linkLogo } from '@renderer/v2/lib/searchInput';
import { useSearchStore } from '@renderer/v2/searchStore';
import { Button } from '../ui/Button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../ui/DropdownMenu';
import { Icon } from '../ui/Icon';
import { Logo } from '../ui/Logo';

export function ProviderMenu({
  url,
  focusInput
}: {
  url?: string;
  focusInput: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const settings = useSearchStore((state) => state.settings);
  const selectProvider = useSearchStore((state) => state.selectProvider);
  const toggle = useSearchStore((state) => state.toggle);
  const dismiss = useSearchStore((state) => state.dismiss);
  const returnToInput = useRef(false);
  const logo = url ? linkLogo(url) : settings.provider;
  const provider = getSearchProvider(settings);
  const label = t('mediaSearch.source', { provider: SEARCH_PROVIDERS[provider] });

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) {
          returnToInput.current = false;
          dismiss();
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-label={label}
          tooltip={label}
          className="mx-1 px-2"
        >
          {logo ? (
            <Logo name={logo} className="size-5" />
          ) : (
            <Icon name="world" className="size-5" />
          )}
          <Icon name="chevronDown" aria-hidden="true" className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-56 border bg-popover/95 text-sm backdrop-blur-xl [scrollbar-width:thin]"
        collisionPadding={8}
        alignOffset={-5}
        sideOffset={10}
        onCloseAutoFocus={(event) => {
          if (!returnToInput.current) return;
          event.preventDefault();
          focusInput();
        }}
      >
        <DropdownMenuRadioGroup
          value={provider}
          onValueChange={(provider) => {
            if (isSearchProvider(provider)) {
              selectProvider(provider);
              returnToInput.current = true;
            }
          }}
        >
          {Object.entries(SEARCH_PROVIDERS).map(
            ([provider, label]) =>
              isSearchProvider(provider) && (
                <DropdownMenuRadioItem
                  key={provider}
                  value={provider}
                  textValue={label}
                  className="h-9 gap-2.5"
                >
                  <span className="flex w-5 justify-center">
                    <Logo name={provider} className="size-4" />
                  </span>
                  {label}
                </DropdownMenuRadioItem>
              )
          )}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {t('mediaSearch.include')}
        </DropdownMenuLabel>
        {(['includeQueue', 'includeHistory'] as const).map((key) => (
          <DropdownMenuCheckboxItem
            key={key}
            checked={settings[key]}
            className="h-9 gap-2.5"
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={() => toggle(key)}
          >
            <Icon
              name={key === 'includeQueue' ? 'list' : 'history'}
              className="mx-0.5 text-muted-foreground"
            />
            {t(key === 'includeQueue' ? 'queue.title' : 'history.title')}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
