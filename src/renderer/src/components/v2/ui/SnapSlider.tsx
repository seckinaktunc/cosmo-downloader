import { useEffect, useId, useRef } from 'react';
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
  options,
  formatLabel,
  onChange,
  disabled = false
}: SnapSliderProps<T>): React.JSX.Element {
  const labelId = useId();
  const drag = useRef<{ pointerId: number; element: HTMLSpanElement } | null>(null);
  const index = Math.max(0, options.indexOf(value));
  const lastIndex = Math.max(0, options.length - 1);
  const sliderDisabled = disabled || options.length <= 1;

  const choosePointerValue = (element: HTMLSpanElement, clientX: number): void => {
    const rect = element.getBoundingClientRect();
    if (sliderDisabled || rect.width <= 0) return;
    const position = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const fraction = getComputedStyle(element).direction === 'rtl' ? 1 - position : position;
    onChange(options[Math.round(fraction * lastIndex)]);
  };

  useEffect(() => {
    const finish = (): void => {
      const current = drag.current;
      drag.current = null;
      if (current?.element.hasPointerCapture(current.pointerId)) {
        current.element.releasePointerCapture(current.pointerId);
      }
    };
    const move = (event: PointerEvent): void => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      choosePointerValue(current.element, event.clientX);
      event.preventDefault();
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
  });

  return (
    <Field className={cn('min-w-0 gap-2', disabled && 'opacity-50')}>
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
          if (!sliderDisabled && options[nextIndex] != null) onChange(options[nextIndex]);
        }}
      />
      <div className="flex h-3 items-center justify-between text-muted-foreground">
        {/* The two edge slots reserve half the size-4 thumb each, matching its travel. */}
        {options.map((option) => (
          <span
            key={option}
            className="flex w-0 justify-center first:w-2 first:justify-start last:w-2 last:justify-end only:justify-start"
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={sliderDisabled}
              aria-label={`${label}: ${formatLabel(option)}`}
              aria-pressed={option === value}
              className={cn(
                'h-5 px-0 text-[10px]! font-normal!',
                option === value && 'font-medium! text-foreground'
              )}
              onClick={() => onChange(option)}
            >
              {formatLabel(option)}
            </Button>
          </span>
        ))}
      </div>
    </Field>
  );
}

export { SnapSlider };
