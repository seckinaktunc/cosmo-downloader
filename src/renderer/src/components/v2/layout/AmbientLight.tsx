import { useEffect, useRef } from 'react';
import { useSummaryMedia } from '@renderer/v2/useSummaryMedia';

async function loadThumbnail(src: string): Promise<HTMLImageElement | undefined> {
  const image = new Image();
  image.alt = '';
  image.src = src;
  try {
    await image.decode();
    return image;
  } catch {
    return undefined;
  }
}

async function crossfade(layer: HTMLDivElement, image?: HTMLImageElement): Promise<void> {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    layer.replaceChildren(...(image ? [image] : []));
    return;
  }

  const timing = { duration: 650, easing: 'ease-in-out' };
  const previous = layer.firstElementChild;
  const fades: Animation[] = [];
  if (image) {
    layer.append(image);
    fades.push(image.animate([{ opacity: 0 }, { opacity: 1 }], timing));
  }
  if (previous) {
    fades.push(previous.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, fill: 'forwards' }));
  }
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
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    />
  );
}
