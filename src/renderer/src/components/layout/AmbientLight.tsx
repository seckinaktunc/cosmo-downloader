import { useEffect, useRef } from 'react';
import { useSummaryMedia } from '@renderer/hooks/useSummaryMedia';

async function loadThumbnail(src: string): Promise<HTMLImageElement | undefined> {
  const image = new Image();
  image.alt = '';
  // Blur a small surface before enlarging it to cover the window.
  image.className =
    'absolute inset-0 m-auto size-[32%] scale-400 object-cover object-bottom-left mix-blend-plus-lighter blur-[clamp(16px,2.5vw,72px)] saturate-160 data-leaving:opacity-0 motion-safe:transition-opacity motion-safe:duration-650 motion-safe:ease-in-out motion-safe:starting:opacity-0';
  image.src = src;
  try {
    await image.decode();
    return image;
  } catch {
    return undefined;
  }
}

async function crossfade(layer: HTMLDivElement, image?: HTMLImageElement): Promise<void> {
  const previous = layer.firstElementChild;
  previous?.setAttribute('data-leaving', '');
  if (image) layer.append(image);
  const fades = layer.getAnimations({ subtree: true });
  await Promise.allSettled(fades.map((fade) => fade.finished));
  previous?.remove();
}

export function AmbientLight({ enabled }: { enabled: boolean }): React.JSX.Element {
  const { metadata } = useSummaryMedia();
  const src = enabled ? metadata?.thumbnail : undefined;
  const container = useRef<HTMLDivElement>(null);
  const transition = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const layer = container.current;
    if (!layer) return;

    let cancelled = false;
    const update = async (): Promise<void> => {
      // Keep the current colors until the next thumbnail is ready.
      const image = src ? await loadThumbnail(src) : undefined;
      if (cancelled) return;

      // Finish an interrupted fade quickly. Only the most recent selection can start the next one.
      for (const animation of layer.getAnimations({ subtree: true })) {
        animation.updatePlaybackRate(4);
      }
      await transition.current;
      if (!cancelled) transition.current = crossfade(layer, image);
    };

    void update();
    return () => {
      cancelled = true;
    };
  }, [src]);

  return (
    <div
      ref={container}
      aria-hidden="true"
      data-slot="ambient-light"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden opacity-(--ambient-opacity) mask-radial-[105%_110%] mask-radial-at-bottom-left mask-radial-to-98%"
    />
  );
}
