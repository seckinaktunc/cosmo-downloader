import * as React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cn } from 'cn';
import {
  formatTimecode,
  normalizeTrimRange,
  parseTimecode,
  TRIM_MIN_LENGTH_SECONDS,
  type NormalizedTrimRange
} from '@shared/trim';
import type { ScrubPreviewStoryboard } from '@shared/types';
import {
  getScrubPreviewFrameSize,
  getScrubPreviewSpriteLayout
} from '@renderer/lib/scrubPreviewLayout';
import { computeFloatingPosition } from '@renderer/lib/floatingPosition';
import { rememberSprite } from '@renderer/lib/scrubPreviewCache';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { Field, FieldTitle } from './Field';
import { hoverCardStyles } from './HoverCard';
import { Icon } from './Icon';
import { InputGroup, InputGroupInput, InputGroupText } from './InputGroup';
import { Slider } from './Slider';
import { Tooltip, TooltipContent, TooltipTrigger } from './Tooltip';

type Thumb = 'start' | 'end';

type DurationSliderProps = {
  label: string;
  startLabel: string;
  endLabel: string;
  value: { startSeconds: number; endSeconds?: number };
  max: number;
  onChange: (value: NormalizedTrimRange) => void;
  scrubPreview?: ScrubPreviewStoryboard;
  disabled?: boolean;
  invalidLabel?: string;
};

type PreviewPosition = { x: number; y: number; timeSeconds: number };

function resolvePreviewFrame(
  storyboard: ScrubPreviewStoryboard,
  timeSeconds: number
): { key: string; url: string; column: number; row: number } | null {
  let remaining = Math.max(
    0,
    Math.min(timeSeconds, storyboard.totalDurationSeconds - storyboard.frameStepSeconds)
  );

  for (let index = 0; index < storyboard.fragments.length; index += 1) {
    const fragment = storyboard.fragments[index];
    if (remaining < fragment.durationSeconds || index === storyboard.fragments.length - 1) {
      const tile = Math.min(
        fragment.frameCount - 1,
        Math.max(0, Math.floor(remaining * storyboard.frameRate))
      );
      const headers = Object.entries(storyboard.headers ?? {}).sort(([left], [right]) =>
        left.localeCompare(right)
      );
      return {
        key: `${fragment.url}\u001f${JSON.stringify(headers)}`,
        url: fragment.url,
        column: tile % storyboard.columns,
        row: Math.floor(tile / storyboard.columns)
      };
    }
    remaining -= fragment.durationSeconds;
  }
  return null;
}

function DurationPreview({
  storyboard,
  position,
  open
}: {
  storyboard: ScrubPreviewStoryboard;
  position: PreviewPosition;
  open: boolean;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const frame = resolvePreviewFrame(storyboard, position.timeSeconds);
  const [images, setImages] = React.useState<ReadonlyMap<string, string>>(() => new Map());
  const key = frame?.key;
  const url = frame?.url;
  const imageUrl = key ? images.get(key) : undefined;
  const headers = storyboard.headers;

  React.useEffect(() => {
    if (!open || !key || !url || imageUrl) return;

    let cancelled = false;
    let image: HTMLImageElement | undefined;
    void window.cosmo.video
      .fetchScrubPreviewFragment({ url, headers })
      .then((result) => {
        if (cancelled || !result.ok) return;
        const dataUrl = result.data.dataUrl;
        image = new Image();
        image.onload = () => {
          if (!cancelled) setImages((current) => rememberSprite(current, key, dataUrl));
        };
        image.src = dataUrl;
      })
      .catch(() => {
        // An unavailable storyboard must not interrupt trimming.
      });

    return () => {
      cancelled = true;
      if (image) image.onload = null;
    };
  }, [headers, imageUrl, key, open, url]);

  const size = getScrubPreviewFrameSize(storyboard.tileWidth);
  const layout = getScrubPreviewSpriteLayout({
    frameWidth: size.width,
    frameHeight: size.height,
    tileWidth: storyboard.tileWidth,
    tileHeight: storyboard.tileHeight,
    columns: storyboard.columns,
    rows: storyboard.rows,
    tileColumn: frame?.column ?? 0,
    tileRow: frame?.row ?? 0
  });

  if (!open || !imageUrl || !frame) return null;

  const timeHeight = 32;
  const floating = computeFloatingPosition({
    anchor: { type: 'point', point: position },
    size: { width: size.width, height: size.height + timeHeight },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    placement: 'top',
    offset: 16
  });

  return createPortal(
    <div
      data-slot="duration-preview"
      role="img"
      aria-label={t('exportSettings.scrubPreview', { time: formatTimecode(position.timeSeconds) })}
      className={cn(hoverCardStyles, 'pointer-events-none fixed z-50 overflow-hidden')}
      style={{ left: floating.left, top: floating.top, width: size.width }}
    >
      <div
        aria-hidden="true"
        className="relative overflow-hidden bg-black"
        style={{ height: size.height }}
      >
        <div
          className="absolute bg-no-repeat"
          style={{
            left: layout.insetX,
            top: layout.insetY,
            width: layout.renderedTileWidth,
            height: layout.renderedTileHeight,
            backgroundImage: imageUrl ? `url(${JSON.stringify(imageUrl)})` : undefined,
            backgroundSize: `${layout.spriteWidth}px ${layout.spriteHeight}px`,
            backgroundPosition: `${layout.spriteOffsetX}px ${layout.spriteOffsetY}px`
          }}
        />
      </div>
      <div className="flex h-8 items-center justify-center border-t text-xs font-medium tabular-nums">
        {formatTimecode(position.timeSeconds)}
      </div>
    </div>,
    document.body
  );
}

function DurationSlider({
  label,
  startLabel,
  endLabel,
  value,
  max,
  onChange,
  scrubPreview,
  disabled = false,
  invalidLabel
}: DurationSliderProps): React.JSX.Element {
  const { t } = useTranslation();
  const labelId = React.useId();
  const cacheRevision = useSettingsStore((state) => state.cacheRevision);
  const sliderRef = React.useRef<HTMLSpanElement>(null);
  const pointerDrag = React.useRef<{
    mode: Thumb | 'range';
    pointerId: number;
    x: number;
    width: number;
    direction: number;
    start: number;
    end: number;
  } | null>(null);
  const [draft, setDraft] = React.useState<{ field: Thumb; text: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [hoveredThumb, setHoveredThumb] = React.useState<Thumb | null>(null);
  const [draggingThumb, setDraggingThumb] = React.useState<Thumb | null>(null);
  const [draggingRange, setDraggingRange] = React.useState(false);
  const [preview, setPreview] = React.useState<PreviewPosition | null>(null);
  const duration = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 0;
  const normalized = normalizeTrimRange(value.startSeconds, value.endSeconds, duration);
  const controlsDisabled = disabled || duration <= 0;
  const sliderDisabled = controlsDisabled || duration <= TRIM_MIN_LENGTH_SECONDS;
  const activeThumb = draggingRange ? null : (draggingThumb ?? hoveredThumb);

  const updatePreviewPosition = React.useCallback((): void => {
    if (!activeThumb || !scrubPreview || duration <= 0) return;
    const thumb = sliderRef.current?.querySelectorAll('[data-slot="slider-thumb"]')[
      activeThumb === 'start' ? 0 : 1
    ];
    if (!thumb) return;
    const rect = thumb.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const timeSeconds = activeThumb === 'start' ? normalized.startSeconds : normalized.endSeconds;
    setPreview((current) =>
      current?.x === x && current.y === y && current.timeSeconds === timeSeconds
        ? current
        : { x, y, timeSeconds }
    );
  }, [activeThumb, duration, normalized.endSeconds, normalized.startSeconds, scrubPreview]);

  React.useLayoutEffect(() => {
    updatePreviewPosition();
  }, [updatePreviewPosition]);

  React.useEffect(() => {
    if (!activeThumb || !scrubPreview) return;
    window.addEventListener('resize', updatePreviewPosition);
    window.addEventListener('scroll', updatePreviewPosition, true);
    const observer = new ResizeObserver(updatePreviewPosition);
    if (sliderRef.current) observer.observe(sliderRef.current);
    return () => {
      window.removeEventListener('resize', updatePreviewPosition);
      window.removeEventListener('scroll', updatePreviewPosition, true);
      observer.disconnect();
    };
  }, [activeThumb, scrubPreview, updatePreviewPosition]);

  const commitRange = React.useCallback(
    (startSeconds: number, endSeconds: number): void => {
      if (controlsDisabled) return;
      setError(null);
      onChange(normalizeTrimRange(startSeconds, endSeconds, duration));
    },
    [controlsDisabled, duration, onChange]
  );

  const commitTimecode = (field: Thumb, text: string): void => {
    setDraft(null);
    if (controlsDisabled) return;
    const parsed = parseTimecode(text);
    if (parsed == null || !Number.isFinite(parsed)) {
      setError(invalidLabel ?? t('exportSettings.trimInvalid'));
      return;
    }
    const next = normalizeTrimRange(
      field === 'start'
        ? Math.min(parsed, normalized.endSeconds - TRIM_MIN_LENGTH_SECONDS)
        : normalized.startSeconds,
      field === 'end'
        ? Math.max(parsed, normalized.startSeconds + TRIM_MIN_LENGTH_SECONDS)
        : normalized.endSeconds,
      duration
    );
    const committed = field === 'start' ? next.startSeconds : next.endSeconds;
    setError(parsed === committed ? null : (invalidLabel ?? t('exportSettings.trimInvalid')));
    onChange(next);
  };

  const getHoveredThumb = React.useCallback((clientX: number): Thumb | null => {
    const thumbs = sliderRef.current?.querySelectorAll('[data-slot="slider-thumb"]');
    if (!thumbs?.length) return null;
    const distances = Array.from(thumbs, (thumb) => {
      const rect = thumb.getBoundingClientRect();
      return Math.abs(clientX - rect.left - rect.width / 2);
    });
    const nearest = distances[0] <= distances[1] ? 0 : 1;
    return distances[nearest] <= 12 ? (nearest === 0 ? 'start' : 'end') : null;
  }, []);

  const startPointer = (event: React.PointerEvent<HTMLSpanElement>): void => {
    if (sliderDisabled || event.button !== 0) return;
    const target = event.target as HTMLElement;
    const thumb = target.closest<HTMLElement>('[data-slot="slider-thumb"]');
    let mode: Thumb | 'range';
    if (thumb) {
      const index = Array.from(
        event.currentTarget.querySelectorAll('[data-slot="slider-thumb"]')
      ).indexOf(thumb);
      mode = index === 0 ? 'start' : 'end';
    } else if (target.closest('[data-slot="slider-range"]')) {
      mode = 'range';
    } else {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    pointerDrag.current = {
      mode,
      pointerId: event.pointerId,
      x: event.clientX,
      width: rect.width,
      direction: getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1,
      start: normalized.startSeconds,
      end: normalized.endSeconds
    };
    setDraggingRange(mode === 'range');
    setDraggingThumb(mode === 'range' ? null : mode);
    setHoveredThumb(null);
    setError(null);
    thumb?.focus({ preventScroll: true });
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const movePointer = (event: React.PointerEvent<HTMLSpanElement>): void => {
    if (pointerDrag.current) {
      event.preventDefault();
    } else {
      setHoveredThumb(getHoveredThumb(event.clientX));
    }
  };

  React.useEffect(() => {
    const finishPointer = (event?: PointerEvent): void => {
      const drag = pointerDrag.current;
      if (!drag || (event && drag.pointerId !== event.pointerId)) return;
      pointerDrag.current = null;
      setDraggingRange(false);
      setDraggingThumb(null);
      setHoveredThumb(event ? getHoveredThumb(event.clientX) : null);
      if (sliderRef.current?.hasPointerCapture(drag.pointerId)) {
        sliderRef.current.releasePointerCapture(drag.pointerId);
      }
    };

    const move = (event: PointerEvent): void => {
      const drag = pointerDrag.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (controlsDisabled) {
        finishPointer(event);
        return;
      }
      const delta = Math.round(((event.clientX - drag.x) / drag.width) * duration * drag.direction);
      if (drag.mode === 'start') {
        commitRange(Math.min(drag.start + delta, drag.end - TRIM_MIN_LENGTH_SECONDS), drag.end);
      } else if (drag.mode === 'end') {
        commitRange(drag.start, Math.max(drag.end + delta, drag.start + TRIM_MIN_LENGTH_SECONDS));
      } else {
        const length = drag.end - drag.start;
        const start = Math.max(0, Math.min(duration - length, drag.start + delta));
        commitRange(start, start + length);
      }
      event.preventDefault();
    };

    const blur = (): void => finishPointer();
    // Keep dragging through floating-preview updates and outside the track.
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', finishPointer);
    window.addEventListener('pointercancel', finishPointer);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finishPointer);
      window.removeEventListener('pointercancel', finishPointer);
      window.removeEventListener('blur', blur);
    };
  }, [commitRange, controlsDisabled, duration, getHoveredThumb]);

  const endPointer = (event: React.PointerEvent<HTMLSpanElement>): void => {
    const drag = pointerDrag.current;
    if (drag && drag.pointerId === event.pointerId) {
      event.preventDefault();
    }
  };

  return (
    <Field className={cn('gap-2', controlsDisabled && 'opacity-90 dark:opacity-50')}>
      <div className="flex items-center justify-between gap-4">
        <FieldTitle id={labelId} className="text-muted-foreground">
          {label}
          {error && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span role="img" aria-label={error} tabIndex={0}>
                  <Icon name="warning" className="size-4 text-destructive" />
                </span>
              </TooltipTrigger>
              <TooltipContent>{error}</TooltipContent>
            </Tooltip>
          )}
        </FieldTitle>
        <span className="text-sm font-semibold tabular-nums">
          {normalized.startSeconds === 0 && normalized.endSeconds === duration
            ? t('exportSettings.trimFull')
            : `${formatTimecode(normalized.startSeconds)} - ${formatTimecode(normalized.endSeconds)}`}
        </span>
      </div>
      <Slider
        ref={sliderRef}
        aria-labelledby={labelId}
        thumbLabels={[startLabel, endLabel]}
        value={[normalized.startSeconds, normalized.endSeconds]}
        min={0}
        max={Math.max(1, duration)}
        step={1}
        minStepsBetweenThumbs={duration > 0 ? TRIM_MIN_LENGTH_SECONDS : 0}
        preserveThumbOrder
        disabled={sliderDisabled}
        className={cn(
          'my-1 [&_[data-slot=slider-thumb]:focus-visible]:ring-2 [&_[data-slot=slider-thumb]:focus-visible]:ring-ring',
          !sliderDisabled &&
            '[&_[data-slot=slider-range]]:cursor-grab [&_[data-slot=slider-range]]:active:cursor-grabbing',
          draggingRange && 'cursor-grabbing'
        )}
        onValueChange={([start, end]) => commitRange(start, end)}
        onPointerDownCapture={startPointer}
        onPointerMove={movePointer}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={() => {
          if (!draggingThumb) setHoveredThumb(null);
        }}
      />
      <div className="grid h-3 grid-cols-2 content-center gap-2">
        {(['start', 'end'] as const).map((field) => {
          const seconds = field === 'start' ? normalized.startSeconds : normalized.endSeconds;
          const text = draft?.field === field ? draft.text : formatTimecode(seconds);
          const fieldLabel = field === 'start' ? startLabel : endLabel;
          return (
            <InputGroup
              key={field}
              className="h-auto gap-1 border-0 bg-transparent! shadow-none has-disabled:opacity-100 dark:has-disabled:opacity-50"
            >
              {field === 'start' && (
                <InputGroupText className="text-xs">{fieldLabel}</InputGroupText>
              )}
              <InputGroupInput
                aria-label={fieldLabel}
                value={text}
                disabled={controlsDisabled}
                className={cn(
                  'h-5 px-1 py-0 text-xs! tabular-nums',
                  field === 'end' && 'text-right'
                )}
                onFocus={() => setDraft({ field, text: formatTimecode(seconds) })}
                onChange={(event) => setDraft({ field, text: event.currentTarget.value })}
                onBlur={(event) => commitTimecode(field, event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }}
              />
              {field === 'end' && <InputGroupText className="text-xs">{fieldLabel}</InputGroupText>}
            </InputGroup>
          );
        })}
      </div>
      {scrubPreview && preview && (
        <DurationPreview
          key={cacheRevision}
          storyboard={scrubPreview}
          position={preview}
          open={activeThumb != null && duration > 0}
        />
      )}
    </Field>
  );
}

export { DurationSlider };
