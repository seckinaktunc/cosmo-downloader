import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useMessageScroller } from '@shadcn/react/message-scroller';
import { useTranslation } from 'react-i18next';
import type { LogBlock, LogPages } from '@renderer/lib/logPages';
import { Button } from '../ui/Button';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport
} from '../ui/MessageScroller';

const LogLine = memo(function LogLine({ line }: { line: string }): React.JSX.Element {
  const { t } = useTranslation();
  const id = useId();
  const { scrollToMessage } = useMessageScroller();
  const text = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  const [feedback, setFeedback] = useState<'copied' | 'copyFailed'>();
  const indent = expanded ? line.match(/^[ \t]+/)?.[0] : undefined;

  useLayoutEffect(() => {
    const element = text.current;
    if (!element) return;
    if (expanded) {
      // Following the live tail would otherwise skip the start of a very long line.
      const viewport = element.closest('[data-slot="message-scroller-viewport"]');
      if (viewport && element.clientHeight > viewport.clientHeight)
        scrollToMessage(id, { align: 'start', scrollMargin: 8 });
      return;
    }
    const measure = (): void => setLong(element.scrollWidth > element.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [line, expanded, id, scrollToMessage]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(undefined), 1500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy(): Promise<void> {
    try {
      const result = await window.cosmo.clipboard.writeText(line);
      setFeedback(result.ok ? 'copied' : 'copyFailed');
    } catch {
      setFeedback('copyFailed');
    }
  }

  return (
    <MessageScrollerItem
      messageId={expanded ? id : undefined}
      className="group/line grid min-h-6 grid-cols-[1.5rem_minmax(0,1fr)_1.5rem] items-start rounded-sm [content-visibility:visible] hover:bg-foreground/5 focus-within:bg-foreground/5"
    >
      {long && (
        <Button
          className="sticky top-0"
          aria-label={t(expanded ? 'logs.actions.collapseLine' : 'logs.actions.expandLine')}
          aria-expanded={expanded}
          size="icon-xs"
          variant="ghost"
          icon={expanded ? 'chevronDown' : 'chevronRight'}
          onClick={() => setExpanded(!expanded)}
        />
      )}
      <span
        ref={text}
        className={
          expanded
            ? 'col-start-2 flex min-w-0 whitespace-pre-wrap wrap-anywhere select-text'
            : 'col-start-2 overflow-hidden text-ellipsis whitespace-pre select-text'
        }
      >
        {/* Reserve the source indentation for every wrapped line, including tabs. */}
        {indent ? (
          <>
            <span className="max-w-1/2 shrink-0 overflow-hidden whitespace-pre">{indent}</span>
            <span className="min-w-0 flex-1 select-text">{line.slice(indent.length)}</span>
          </>
        ) : (
          line
        )}
      </span>
      <Button
        className="sticky top-0 opacity-0 transition-opacity group-hover/line:opacity-100 focus-visible:opacity-100"
        size="icon-xs"
        variant="ghost"
        icon={feedback === 'copied' ? 'check' : feedback === 'copyFailed' ? 'warning' : 'copy'}
        aria-label={t(feedback ? `logs.feedback.${feedback}` : 'logs.actions.copyLine')}
        onClick={() => void copy()}
      />
    </MessageScrollerItem>
  );
});

// Reserve the collapsed height for offscreen blocks. Only nearby lines need controls
// and text measurement. Keep an expanded or focused block mounted while scrolling.
const LogRows = memo(function LogRows({ block }: { block: LogBlock }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setVisible(entry.isIntersecting || !!element.querySelector(':focus, [aria-expanded=true]'));
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <MessageScrollerItem
      ref={ref}
      messageId={String(block.id)}
      className="[content-visibility:visible]"
      style={visible ? undefined : { height: `${block.lines.length * 1.5}rem` }}
    >
      {visible && block.lines.map((line, index) => <LogLine key={index} line={line} />)}
    </MessageScrollerItem>
  );
});

type LogOutputProps = {
  pages: LogPages;
  loadOlder: () => void;
};

export function LogOutput({ pages, loadOlder }: LogOutputProps): React.JSX.Element {
  const { t } = useTranslation();
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = content.current?.firstElementChild;
    if (!first || !pages.before) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && viewport.current && viewport.current.scrollTop < 180)
          loadOlder();
      },
      { root: viewport.current, rootMargin: '180px 0px 0px' }
    );
    observer.observe(first);
    return () => observer.disconnect();
  }, [loadOlder, pages.before]);

  return (
    <MessageScrollerProvider defaultScrollPosition="end" autoScroll>
      <MessageScroller>
        <MessageScrollerViewport
          ref={viewport}
          dir="ltr"
          aria-label={t('logs.title')}
          preserveScrollOnPrepend
          onScroll={(event) => {
            if (event.currentTarget.scrollTop < 180) loadOlder();
          }}
          className="scroll-fade-y outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <MessageScrollerContent
            ref={content}
            className="gap-0 px-1 py-2 font-mono text-xs leading-6 text-muted-foreground"
            aria-live="off"
          >
            {pages.blocks.map((block) => (
              <LogRows key={block.id} block={block} />
            ))}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton
          aria-label={t('actions.scrollToBottom')}
          size="icon-lg"
          className="rounded-full shadow-lg shadow-black/35 motion-reduce:transition-none"
          render={
            <Button size="icon-lg" variant="secondary" tooltip={t('actions.scrollToBottom')} />
          }
        />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
