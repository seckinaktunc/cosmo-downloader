import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { cn } from 'cn';
import { Button } from './Button';
import { Field, FieldTitle } from './Field';
import { Slider } from './Slider';

type SnapSliderProps<T extends number | string> = {
  label: string;
  value: T;
  options: readonly T[];
  formatLabel: (value: T) => string;
  onChange: (value: T) => void;
  disabled?: boolean;
};

function SnapSlider<T extends number | string>({
  label,
  value,
  options: choices,
  formatLabel,
  onChange,
  disabled = false
}: SnapSliderProps<T>): React.JSX.Element {
  // A saved choice can be outside the initial placeholder range before a source is loaded.
  const options =
    disabled && !choices.includes(value)
      ? [...choices, value].sort((a, b) => (Number(a) || 0) - (Number(b) || 0))
      : choices;
  const labelId = useId();
  const ticks = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState<Record<number, 'dot' | 'hide'>>({});
  const drag = useRef<{ pointerId: number; element: HTMLSpanElement; last?: T } | null>(null);
  const index = Math.max(0, options.indexOf(value));
  const lastIndex = Math.max(0, options.length - 1);
  const sliderDisabled = disabled || options.length <= 1;
  const labels = options.map(formatLabel);
  const labelKey = labels.join('|');

  useEffect(() => {
    const row = ticks.current;
    if (!row || lastIndex < 2) return;
    const observer = new ResizeObserver(() => {
      if (!row.clientWidth) return;
      const ticks = row.querySelectorAll<HTMLElement>('[data-tick]');
      if (ticks.length !== lastIndex + 1) return;
      // Reserve both end labels and replace only overlapping intermediate labels with dots.
      const step = (row.clientWidth - 16) / lastIndex;
      const end = row.clientWidth - ticks[lastIndex].offsetWidth;
      let start = ticks[0].offsetWidth;
      const hidden: Record<number, 'dot' | 'hide'> = {};
      for (let i = 1; i < lastIndex; i++) {
        const center = 8 + i * step;
        const half = ticks[i].offsetWidth / 2;
        if (center - half >= start + 6 && center + half <= end - 6) {
          start = center + half;
        } else if (center >= start + 8 && center <= end - 8) {
          hidden[i] = 'dot';
          start = center + 2;
        } else {
          hidden[i] = 'hide';
        }
      }
      setCompact(hidden);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [lastIndex, labelKey]);

  const choosePointerValue = (element: HTMLSpanElement, clientX: number): void => {
    const rect = element.getBoundingClientRect();
    if (sliderDisabled || rect.width <= 16) return;
    const position = Math.max(0, Math.min(1, (clientX - rect.left - 8) / (rect.width - 16)));
    const fraction = getComputedStyle(element).direction === 'rtl' ? 1 - position : position;
    const next = options[Math.round(fraction * lastIndex)];
    // Compare within this gesture. An intentional click on a capped source
    // option can still change the remembered preference for future sources.
    const current = drag.current;
    if (!current || current.last === next) return;
    current.last = next;
    onChange(next);
  };

  const move = useEffectEvent((event: PointerEvent): void => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    choosePointerValue(current.element, event.clientX);
    event.preventDefault();
  });

  useEffect(() => {
    const finish = (): void => {
      const current = drag.current;
      drag.current = null;
      if (current?.element.hasPointerCapture(current.pointerId)) {
        current.element.releasePointerCapture(current.pointerId);
      }
    };
    const end = (event: PointerEvent): void => {
      if (drag.current?.pointerId === event.pointerId) finish();
    };
    // Follow the pointer even if Electron releases capture during a drag.
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', finish);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', finish);
    };
  }, []);

  return (
    <Field className={cn('min-w-0 gap-2', disabled && 'opacity-90 dark:opacity-50')}>
      <div className="flex items-center justify-between gap-2">
        <FieldTitle id={labelId} className="text-muted-foreground">
          {label}
        </FieldTitle>
        <span className="text-sm font-semibold">{formatLabel(value)}</span>
      </div>
      <Slider
        aria-labelledby={labelId}
        thumbLabels={[label]}
        thumbValueTexts={[formatLabel(value)]}
        min={0}
        max={Math.max(1, lastIndex)}
        step={1}
        value={[index]}
        disabled={sliderDisabled}
        className="my-1 [&_[data-slot=slider-thumb]:focus-visible]:ring-2 [&_[data-slot=slider-thumb]:focus-visible]:ring-ring"
        onPointerDownCapture={(event) => {
          if (sliderDisabled || event.button !== 0) return;
          drag.current = { pointerId: event.pointerId, element: event.currentTarget };
          event.currentTarget
            .querySelector<HTMLElement>('[role="slider"]')
            ?.focus({ preventScroll: true });
          choosePointerValue(event.currentTarget, event.clientX);
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (drag.current) event.preventDefault();
        }}
        onValueChange={([nextIndex]) => {
          if (!drag.current && !sliderDisabled && options[nextIndex] != null)
            onChange(options[nextIndex]);
        }}
      />
      <div ref={ticks} className="flex h-3 items-center justify-between text-muted-foreground">
        {/* The two edge slots reserve half the size-4 thumb each, matching its travel. */}
        {options.map((option, i) => {
          const mode = i > 0 && i < lastIndex ? compact[i] : undefined;
          return (
            <span
              key={option}
              className="flex w-0 justify-center first:w-2 first:justify-start last:w-2 last:justify-end only:justify-start"
            >
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={sliderDisabled}
                aria-label={`${label}: ${labels[i]}`}
                aria-pressed={option === value}
                tooltip={mode === 'dot' ? labels[i] : undefined}
                className={cn(
                  'h-5 px-0 text-[10px]! font-normal! disabled:opacity-100 dark:disabled:opacity-50',
                  mode && 'w-3 overflow-hidden',
                  mode === 'hide' && 'invisible',
                  option === value && 'font-medium! text-foreground'
                )}
                onClick={() => onChange(option)}
              >
                <span data-tick className={cn('w-max shrink-0', mode && 'invisible absolute')}>
                  {labels[i]}
                </span>
                {mode === 'dot' && <span className="size-1 rounded-full bg-current" />}
              </Button>
            </span>
          );
        })}
      </div>
    </Field>
  );
}

export { SnapSlider };
