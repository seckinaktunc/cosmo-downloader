import { IconChevronsRight, IconLogs } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';

type SplashButtonProps = {
  icon: 'logs' | 'chevronsRight';
  iconPosition?: 'start' | 'end';
  label: string;
  disabled?: boolean;
  onClick: () => void;
};

const RIPPLE_DURATION_MS = 600;

export function SplashButton({
  icon,
  iconPosition = 'start',
  label,
  disabled,
  onClick
}: SplashButtonProps): React.JSX.Element {
  const Glyph = icon === 'logs' ? IconLogs : IconChevronsRight;
  const [ripples, setRipples] = useState<
    Array<{ x: number; y: number; size: number; key: number }>
  >([]);
  const rippleKey = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const active = timers.current;
    return () => {
      active.forEach((timer) => clearTimeout(timer));
      active.clear();
    };
  }, []);

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const x = (event.detail === 0 ? rect.width / 2 : event.clientX - rect.left) - size / 2;
    const y = (event.detail === 0 ? rect.height / 2 : event.clientY - rect.top) - size / 2;
    const key = rippleKey.current++;
    setRipples((items) => [...items, { x, y, size, key }]);
    const timer = setTimeout(() => {
      setRipples((items) => items.filter((item) => item.key !== key));
      timers.current.delete(timer);
    }, RIPPLE_DURATION_MS);
    timers.current.add(timer);
    onClick();
  };

  return (
    <button
      data-slot="button"
      data-variant="secondary"
      data-size="default"
      data-icon="true"
      data-label={label}
      className="group/button relative inline-flex shrink-0 items-center justify-center whitespace-nowrap overflow-hidden cursor-pointer focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-not-allowed disabled:opacity-50 duration-300 hover:duration-0 [&_[data-slot=label]]:transition-colors [&_[data-slot=label]]:duration-300 hover:[&_[data-slot=label]]:duration-0 [&_[data-slot=icon]]:transition-opacity [&_[data-slot=icon]]:duration-300 hover:[&_[data-slot=icon]]:duration-0 bg-gray-850 [&_[data-slot=label]]:text-white/50 [&_[data-slot=icon]]:opacity-50 border border-white/10 hover:bg-gray-800 not-disabled:hover:[&_[data-slot=icon]]:opacity-100 h-11 px-3 gap-2 [&_[data-slot=label]]:text-base no-drag rounded-lg"
      disabled={disabled}
      onClick={handleClick}
    >
      <span className="pointer-events-none absolute inset-0">
        {ripples.map(({ key, x, y, size }) => (
          <span
            className="animate-rippling absolute rounded-full bg-white/25"
            key={key}
            style={
              {
                width: size,
                height: size,
                top: y,
                left: x,
                transform: 'scale(0)',
                '--duration': `${RIPPLE_DURATION_MS}ms`
              } as React.CSSProperties
            }
          />
        ))}
      </span>
      <span
        className={`${iconPosition === 'start' ? 'flex-row' : 'flex-row-reverse'} relative z-10 inline-flex items-center justify-center gap-[inherit]`}
      >
        <span data-slot="icon">
          <Glyph stroke={2} className="shrink-0" style={{ width: '1.25rem', height: '1.25rem' }} />
        </span>
        <span data-slot="label">{label}</span>
      </span>
    </button>
  );
}
