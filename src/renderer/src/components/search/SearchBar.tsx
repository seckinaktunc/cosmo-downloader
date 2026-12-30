import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getMetadataAutoFetchKey } from '@renderer/lib/metadataAutoFetch';
import { readValidClipboardUrl } from '@renderer/lib/urlInput';
import { useDisplayMetadata } from '@renderer/hooks/useDisplayMetadata';
import { useHistoryStore } from '@renderer/stores/historyStore';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore } from '@renderer/stores/uiStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import { classifyInput, getSearchShortcut, pastedLink } from '@renderer/lib/searchInput';
import { useSearchStore } from '@renderer/stores/searchStore';
import { openMediaItem } from '@renderer/lib/mediaTabs';
import { commitLink, useClipboardUrl } from '@renderer/hooks/useMediaLink';
import type { LocalSearchItem, SearchItem } from '@shared/search';
import { Button } from '../ui/Button';
import { InputGroup, InputGroupAddon } from '../ui/InputGroup';
import { Separator } from '../ui/Separator';
import { UrlInput } from '../ui/UrlInput';
import { ProviderMenu } from './ProviderMenu';
import { SearchResults } from './SearchResults';

export function SearchBar({ isWindows }: { isWindows: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [active, highlight] = useState<string>();
  const [composition, setComposition] = useState<string>();
  const search = useSearchStore();
  const settings = useSettingsStore((state) => state.settings);
  const url = useVideoStore((state) => state.url);
  const fetching = useVideoStore((state) => state.stage === 'fetching_metadata');
  const target = useUiStore((state) => state.activeExportTarget);
  const metadata = useDisplayMetadata();
  const saved = target?.type === 'queue' || target?.type === 'history';
  const link = saved ? (metadata?.webpageUrl ?? metadata?.url ?? '') : url;
  const value = search.draft ?? link;
  const kind = classifyInput(value);
  const empty = kind === 'empty';
  const { clipboardUrl, refreshClipboard } = useClipboardUrl(empty);
  const isLink = kind === 'url';
  const autoFetchKey =
    !saved && composition === undefined && search.draft === null && classifyInput(url) === 'url'
      ? getMetadataAutoFetchKey(url, settings)
      : null;
  const placeholder = t('mediaSearch.placeholder');
  const visible =
    search.open &&
    !isLink &&
    (kind === 'query' ||
      (empty && settings?.rememberRecentSearches !== false && search.settings.recent.length > 0) ||
      search.saveFailed);

  useEffect(() => {
    if (!settings?.autoPasteLinks || !empty || saved) return;
    return window.cosmo.clipboard.onLink((link) => {
      // Never replace a draft while the user is typing.
      if (document.activeElement?.matches('input,textarea,[contenteditable=true]')) return;
      commitLink(link);
    });
  }, [settings?.autoPasteLinks, empty, saved]);

  useEffect(() => {
    if (!autoFetchKey) return;
    const timer = window.setTimeout(() => {
      const current = useSettingsStore.getState().settings;
      const video = useVideoStore.getState();
      if (!current || video.url !== url || useSearchStore.getState().draft !== null) return;
      // Explicit retries and automatic fetches share one request key. The
      // debounce must not restart a retry or replace its result and edits.
      if (video.fetchKey === autoFetchKey) return;
      void video.fetchMetadata(current);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [autoFetchKey, url]);

  useEffect(() => {
    if (!isWindows) return;
    return window.cosmo.window.onTitleBarMouseDown(() => {
      input.current?.blur();
      useSearchStore.getState().dismiss();
    });
  }, [isWindows]);

  function change(next: string): void {
    highlight(undefined);
    const shortcut = getSearchShortcut(next);
    const text = shortcut?.query ?? next;
    if (classifyInput(text) === 'url') commitLink(text);
    else {
      // A draft replacing an unsaved URL invalidates both its debounce and
      // any outstanding fetch. A saved selection can coexist with a query.
      if (!saved && url) commitLink('');
      search.edit(text, shortcut?.provider);
    }
  }

  function focusInput(): void {
    input.current?.focus();
    if (!isLink) search.focus();
  }

  function clear(): void {
    if (search.draft === null) commitLink('');
    else search.edit('');
    highlight(undefined);
    input.current?.focus();
    search.focus();
  }

  async function paste(): Promise<void> {
    const next = await readValidClipboardUrl();
    if (next && !input.current?.value.trim()) commitLink(next);
    else focusInput();
  }

  async function select(item: SearchItem | LocalSearchItem): Promise<void> {
    const ui = useUiStore.getState();
    if ('source' in item) {
      const available =
        item.source === 'queue'
          ? useQueueStore.getState().items.some((existing) => existing.id === item.id)
          : await useHistoryStore.getState().ensureEntry(item.id);
      const current = useSearchStore.getState();
      if (
        current.query !== search.query ||
        current.settings.provider !== search.settings.provider ||
        !current.open
      )
        return;
      if (!available) {
        void current.refreshLocal();
        return;
      }
      search.remember();
      search.edit(null);
      useVideoStore.getState().clear();
      openMediaItem(item.source, item.id);
    } else {
      search.remember();
      commitLink(item.url);
    }
    ui.setActiveContent('exportSettings');
    input.current?.blur();
  }

  function keyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (visible) event.preventDefault();
      search.dismiss();
      highlight(undefined);
      return;
    }
    const list = visible ? document.getElementById(listId) : null;
    const options = Array.from(
      list?.querySelectorAll<HTMLButtonElement>('[role="option"]:enabled') ?? []
    );
    const index = options.findIndex((item) => item.id === active);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!visible) return focusInput();
      if (options.length === 0) return;
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const next =
        options[
          index < 0
            ? direction === 1
              ? 0
              : options.length - 1
            : (index + direction + options.length) % options.length
        ];
      highlight(next.id);
      next.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (index >= 0) options[index].click();
      else if (kind === 'query') search.submit();
    }
  }

  return (
    <div
      className="[-webkit-app-region:no-drag] relative h-full min-w-0 flex-1"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          search.dismiss();
          highlight(undefined);
        }
      }}
    >
      <InputGroup className="[-webkit-app-region:no-drag] select-text w-full h-full bg-foreground/5!">
        <ProviderMenu url={isLink ? value : undefined} focusInput={focusInput} />
        <Separator orientation="vertical" className="my-2.5" />
        <UrlInput
          ref={input}
          id="inline-end-input"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls={visible ? listId : undefined}
          aria-activedescendant={visible ? active : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          aria-label={placeholder}
          highlightUrl={isLink}
          className="ps-3"
          value={composition ?? value}
          onChange={(event) => {
            if ((event.nativeEvent as InputEvent).isComposing) {
              if (!saved && url && event.currentTarget.value !== url) commitLink('');
              setComposition(event.currentTarget.value);
            } else change(event.currentTarget.value);
          }}
          onPaste={(event) => {
            const field = event.currentTarget;
            // Preserve ordinary paste when editing part of an existing link.
            if (isLink && (field.selectionStart !== 0 || field.selectionEnd !== field.value.length))
              return;
            const extracted = pastedLink(event.clipboardData.getData('text'));
            if (!extracted) return;
            event.preventDefault();
            commitLink(extracted);
          }}
          onKeyDown={keyDown}
          onFocus={() => {
            void refreshClipboard();
            if (!isLink) search.focus();
          }}
          onClick={focusInput}
          onCompositionEnd={(event) => {
            setComposition(undefined);
            change(event.currentTarget.value);
          }}
        />
        <InputGroupAddon align="inline-end" className="gap-0 p-0 px-2">
          {kind === 'query' && (
            <Button
              type="button"
              icon={search.loading ? 'spinner' : 'search'}
              size="icon"
              variant="ghost"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                focusInput();
                search.submit();
              }}
              tooltip={t('search.action')}
              aria-label={t('search.action')}
            />
          )}
          <Button
            type="button"
            icon={
              empty ? (clipboardUrl ? 'paste' : 'search') : fetching && isLink ? 'spinner' : 'close'
            }
            size="icon"
            variant="ghost"
            onMouseDown={(event) => event.preventDefault()}
            onClick={empty ? () => void paste() : clear}
            tooltip={
              empty ? t(clipboardUrl ? 'actions.paste' : 'search.action') : t('actions.clear')
            }
            aria-label={
              empty ? t(clipboardUrl ? 'actions.paste' : 'search.action') : t('actions.clear')
            }
          />
        </InputGroupAddon>
      </InputGroup>
      {visible && (
        <SearchResults
          id={listId}
          active={active}
          highlight={highlight}
          select={(item) => void select(item)}
        />
      )}
    </div>
  );
}
