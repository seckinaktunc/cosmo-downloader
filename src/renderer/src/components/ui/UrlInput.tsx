import { useState } from 'react';
import { cn } from 'cn';
import { InputGroupInput } from './InputGroup';

type UrlInputProps = Omit<
  React.ComponentProps<typeof InputGroupInput>,
  'value' | 'defaultValue'
> & {
  value: string;
  highlightUrl?: boolean;
};

function getDisplayParts(value: string): { prefix: string; hostname: string; suffix: string } {
  const raw = value.trim();
  const address = raw.replace(/^https?:\/\//i, '');
  const fallback = { prefix: '', hostname: '', suffix: address };

  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
  } catch {
    return fallback;
  }

  const match = address.match(/^([^/?#\\]*@)?(\[[^\]]+\]|[^:/?#\\]+)(:\d+)?([\s\S]*)$/);
  if (!match) return fallback;
  const [, credentials = '', host, port = '', rest] = match;
  if (/\s/.test(host)) return fallback;
  const www = /^www\./i.exec(host)?.[0] ?? '';

  return { prefix: credentials + www, hostname: host.slice(www.length), suffix: port + rest };
}

function UrlInput({
  value,
  highlightUrl = true,
  className,
  onFocus,
  onBlur,
  ...props
}: UrlInputProps): React.JSX.Element {
  const [focused, setFocused] = useState(false);
  const showDisplay = highlightUrl && !focused && value.length > 0;
  const display = getDisplayParts(value);

  return (
    <div data-slot="url-input" className="relative flex min-w-0 flex-1 items-center self-stretch">
      <InputGroupInput
        {...props}
        value={value}
        className={cn(
          'px-4 pr-1.5 text-foreground transition-none',
          showDisplay && 'text-transparent! caret-transparent',
          className
        )}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
      />
      {showDisplay && (
        <div
          data-slot="url-input-display"
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 flex items-center px-4 pr-1.5 text-muted-foreground',
            className
          )}
        >
          <span className="truncate">
            {display.prefix}
            <span className="text-foreground">{display.hostname}</span>
            {display.suffix}
          </span>
        </div>
      )}
    </div>
  );
}

export { UrlInput };
