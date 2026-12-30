import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { QUEUE_WINDOW_THRESHOLD, type QueueViewport } from '@renderer/lib/queueWindow';

export function useQueueViewport(length: number): {
  list: RefObject<HTMLDivElement | null>;
  viewport: QueueViewport;
} {
  const list = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<QueueViewport>({
    first: 0,
    count: 10,
    height: 77
  });
  const windowed = length > QUEUE_WINDOW_THRESHOLD;
  useLayoutEffect(() => {
    const element = list.current;
    if (!windowed || !element) return;

    const measure = (): void => {
      if (!element.clientHeight) return;
      // Include the border's actual size at the current screen scale.
      const row = element.querySelector('[role="listitem"]');
      const height = row?.getBoundingClientRect().height;
      if (!height) return;
      const first = Math.floor(element.scrollTop / height);
      const count = Math.ceil(element.clientHeight / height) + 1;
      const rowData = element.contains(document.activeElement)
        ? document.activeElement?.closest<HTMLElement>('[role="listitem"]')?.dataset
        : undefined;
      const focused = rowData?.queueId ?? rowData?.historyId;
      setViewport((previous) =>
        previous.height === height &&
        previous.count === count &&
        previous.focused === focused &&
        Math.abs(previous.first - first) < 4
          ? previous
          : { first, count, height, focused }
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener('scroll', measure, { passive: true });
    element.addEventListener('focusin', measure);
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
      element.removeEventListener('focusin', measure);
    };
  }, [windowed]);

  return { list, viewport };
}
