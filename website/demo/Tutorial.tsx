import { useEffect, useEffectEvent, useLayoutEffect, useState } from 'react';
import { Icon } from '@renderer/components/ui/Icon';
import {
  firstVisit,
  rememberTutorial,
  type Outcome,
  type Step,
  type Guide,
  type TargetBox
} from '../lib/tutorial';
import { commitLink } from '@renderer/hooks/useMediaLink';
import { openMediaTab, useMediaOverview } from '@renderer/lib/mediaTabs';
import { useQueueStore } from '@renderer/stores/queueStore';
import { useSearchStore } from '@renderer/stores/searchStore';
import { useSettingsStore } from '@renderer/stores/settingsStore';
import { useUiStore } from '@renderer/stores/uiStore';
import { useVideoStore } from '@renderer/stores/videoStore';
import { DEMO_TITLE, DEMO_URL } from './fixtures';

function notify(event: Outcome | 'started') {
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'cosmo:' + event }, window.location.origin);
  }
}

export function Tutorial() {
  const [visible, setVisible] = useState(firstVisit);

  useEffect(() => {
    function replay(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      if (event.data?.type !== 'cosmo:replay') return;
      // Reload only this frame to reset the in-memory queue, history and timers.
      rememberTutorial();
      window.location.reload();
    }
    window.addEventListener('message', replay);
    if (visible) notify('started');
    return () => window.removeEventListener('message', replay);
  }, [visible]);

  function end(outcome: Outcome) {
    rememberTutorial(outcome);
    setVisible(false);
    notify(outcome);
  }

  return visible ? <Walkthrough end={end} /> : null;
}

const input = '#inline-end-input';
const radio = '[role="radiogroup"][aria-label="Output format"] [role="radio"][value="mp3"]';
const bottom = '[data-slot="app-bottom-bar"]';
const slider = '[data-slot="slider-thumb"][aria-label="Start"]';
const targets: Partial<Record<Step, string>> = {
  search: input,
  loading: input,
  choose: '[role="listbox"] [role="option"][id*="-online-"]',
  format: radio,
  trim: slider,
  overview: '#media-overview-toggle',
  queue: '#media-overview [data-slot="media-actions"] button',
  start: bottom + ' button:has([data-name="cosmo"])',
  progress: bottom,
  history: '[role="tab"][aria-label="History"]'
};

function targetFor(step: Step) {
  const selector = targets[step];
  return selector ? document.querySelector<HTMLElement>(selector) : null;
}

function searchSample() {
  commitLink('');
  document.querySelector<HTMLInputElement>(input)?.focus({ preventScroll: true });
  const search = useSearchStore.getState();
  search.edit(DEMO_TITLE);
  search.submit();
}

function Walkthrough({ end }: { end: (outcome: Outcome) => void }) {
  const [phase, go] = useState<Exclude<Step, 'choose' | 'loading'>>('welcome');
  const hasResult = useSearchStore((s) => s.open && s.online[0]?.url === DEMO_URL);
  const stage = useVideoStore((s) => s.stage);
  const duration = useVideoStore((s) => s.metadata?.duration);
  const fullLength = useUiStore(
    ({ previewExportSettings: settings }) =>
      !settings.trimStartSeconds && settings.trimEndSeconds === duration
  );
  const step =
    phase !== 'search'
      ? phase
      : stage === 'fetching_metadata'
        ? 'loading'
        : hasResult
          ? 'choose'
          : 'search';
  const rect = useSpotlight(step, () => end('skip'));

  useEffect(() => {
    const guide: Guide = { step, fullLength, target: rect };
    window.parent.postMessage({ type: 'cosmo:guide', guide }, location.origin);
  }, [step, fullLength, rect]);

  // Observe the app itself so manual actions, keyboard input and the guide buttons
  // all advance on the same events. In particular the timer belongs to the bridge.
  useEffect(() => {
    switch (phase) {
      case 'search':
        return useVideoStore.subscribe(({ stage }) => {
          if (stage === 'ready') go('format');
        });
      case 'format': {
        // Clicking a checked radio again after Back does not fire a change event.
        function onSelect(event: MouseEvent) {
          if (event.target instanceof Element && event.target.matches(radio)) go('trim');
        }
        document.addEventListener('click', onSelect, true);
        return () => document.removeEventListener('click', onSelect, true);
      }
      case 'overview':
        return useMediaOverview.subscribe(({ open }) => {
          if (open) go('queue');
        });
      case 'queue':
        return useQueueStore.subscribe(({ items }) => {
          if (items[0]?.status !== 'pending') return;
          useMediaOverview.getState().setOpen(false);
          go('start');
        });
      case 'start':
        return useQueueStore.subscribe(({ items }) => {
          if (items[0]?.status === 'active') go('progress');
        });
      case 'progress':
        return useQueueStore.subscribe(({ items }) => {
          if (items[0]?.status !== 'active') go('history');
        });
      case 'history':
        return useSettingsStore.subscribe(({ settings }) => {
          if (settings?.lastMediaTab === 'history') end('complete');
        });
      default:
        return;
    }
  }, [phase, end]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      end('skip');
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [end]);

  useEffect(() => {
    // Only focus the desktop search field. Avoid auto-opening tooltips or a phone keyboard.
    if (phase === 'search' && !matchMedia('(pointer: coarse)').matches)
      targetFor(phase)?.focus({ preventScroll: true });
  }, [phase]);

  function next() {
    switch (step) {
      case 'welcome':
        return go('search');
      case 'search':
        return searchSample();
      case 'choose':
        // Moving focus from the frame to the guide can close the results.
        useSearchStore.getState().remember();
        commitLink(DEMO_URL);
        document.querySelector<HTMLInputElement>(input)?.blur();
        return;
      case 'trim': {
        if (duration && fullLength) {
          useUiStore
            .getState()
            .updatePreviewExportSettings({ trimEndSeconds: Math.min(30, duration) });
        }
        return go('overview');
      }
      case 'history':
        return openMediaTab('history');
      default:
        targetFor(step)?.click();
    }
  }

  async function back() {
    switch (step) {
      case 'search':
      case 'choose':
      case 'loading':
        commitLink('');
        if (step === 'search') go('welcome');
        else document.querySelector<HTMLInputElement>(input)?.focus({ preventScroll: true });
        break;
      case 'format':
        searchSample();
        go('search');
        break;
      case 'trim':
        go('format');
        break;
      case 'overview':
        go('trim');
        break;
      case 'queue':
        useMediaOverview.getState().setOpen(false);
        go('overview');
        break;
      case 'start': {
        const queue = useQueueStore.getState();
        if (queue.items[0]?.status === 'pending') await queue.remove(queue.items[0].id);
        useMediaOverview.getState().setOpen(true);
        go('queue');
        break;
      }
    }
  }

  useEffect(() => {
    function command(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      const message = event.data;
      if (message?.type !== 'cosmo:action') return;
      if (message.action === 'skip') return end('skip');
      if (message.step !== step) return;
      if (message.action === 'next') next();
      if (message.action === 'back') void back();
    }
    window.addEventListener('message', command);
    return () => window.removeEventListener('message', command);
  });

  const below = rect && rect.top + rect.height / 2 < window.innerHeight / 2;
  return (
    <div className="cosmo-guide" aria-hidden>
      {rect && (
        <div className="cosmo-guide-ring" style={rect}>
          <Icon
            name="arrowRight"
            className="absolute left-1/2 -translate-x-1/2 text-primary"
            size={24}
            style={
              below
                ? { top: 'calc(100% + 4px)', transform: 'rotate(-90deg)' }
                : { bottom: 'calc(100% + 4px)', transform: 'rotate(90deg)' }
            }
          />
        </div>
      )}
    </div>
  );
}

function useSpotlight(step: Step, onExplore: () => void) {
  const leave = useEffectEvent(onExplore);
  const [position, setPosition] = useState<{ step: Step; box: TargetBox } | null>(null);
  useLayoutEffect(() => {
    const control = targetFor(step);

    const target =
      control &&
      ((step === 'format' && control.closest('label')) ||
        (step === 'trim' && control.closest('[data-slot="field"]')) ||
        (step === 'search' && control.closest('[data-slot="url-input"]')) ||
        control);

    // Include the Paste / Clear controls, leaving the provider menu outside.
    const addon = step === 'search' ? target?.nextElementSibling : null;
    // A visitor can use the rest of the app at any time. Leave the tutorial
    // when they choose a different workflow, without changing that action.
    function explore(event: Event) {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      if (event.target.closest('[data-window-controls]')) return;
      const item = event.target.closest(
        'button, label, input, [role="tab"], [role="option"], [role="slider"]'
      );
      if (!item || target?.contains(item) || addon?.contains(item)) return;
      if (
        (step === 'choose' || step === 'search') &&
        item.closest('[data-slot="url-input"], [role="listbox"]')
      )
        return;
      leave();
    }
    document.addEventListener('click', explore, true);
    if (!target) return () => document.removeEventListener('click', explore, true);
    function measure() {
      const area = target!.getBoundingClientRect();
      const gap = step === 'progress' ? -2 : 5;
      const left = Math.max(2, area.left - gap);
      const top = Math.max(2, area.top - gap);
      const right = addon?.getBoundingClientRect().right ?? area.right;
      const width = Math.min(window.innerWidth - 2, right + gap) - left;
      const height = Math.min(window.innerHeight - 2, area.bottom + gap) - top;
      setPosition(width > 0 && height > 0 ? { step, box: { left, top, width, height } } : null);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(target);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    document.addEventListener('animationend', measure);
    return () => {
      document.removeEventListener('click', explore, true);
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      document.removeEventListener('animationend', measure);
    };
  }, [step]);
  return position?.step === step ? position.box : null;
}
