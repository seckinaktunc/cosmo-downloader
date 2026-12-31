"use client";

import { useEffect, useRef, useState } from "react";
import Button from "./Button";
import DemoWindow from "./DemoWindow";
import {
  COMPACT_WINDOW_WIDTH,
  EXPANDED_WINDOW_SIZE,
} from "../../../src/shared/windowGeometry";
import { RippleBackground } from "./RippleBackground";
import { Badge } from "@renderer/components/ui/Badge";
import { steps, rememberTutorial, type Guide, type GuideAction } from "@/lib/tutorial";

// Give V2 the same viewport it uses on desktop, including for popovers. Scaling
// a single frame keeps the tutorial arrows attached to the actual controls.
const { width, height: initialHeight } = EXPANDED_WINDOW_SIZE;

export default function AppDemo({ mobile = false }: { mobile?: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  // Electron starts at initialHeight, then fits the export rows measured by V2.
  // Keep that measurement while compact, maximized, minimized or closed.
  const [height, setHeight] = useState<number>(initialHeight);
  const [compactHeight, setCompactHeight] = useState<number | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [windowState, setWindowState] = useState<"open" | "minimized" | "closed">("open");
  const expanded = compactHeight === null && maximized;
  const open = windowState === "open";
  const [tour, setTour] = useState<"idle" | "active" | "done">("idle");
  const [zoom, setZoom] = useState<number>();
  const [guide, setGuide] = useState<Guide>();
  // Compact has the same display scale as the expanded app. Fitting it again
  // would stretch the narrower frame to the original window width.
  const fit = Math.min(bounds.width / width, bounds.height / height, 1);
  const target = guide?.target;
  // Fit the whole control, including both trim handles, unless the visitor has zoomed.
  const autoZoom =
    guide && !target
      ? fit
      : Math.min(0.85, (bounds.width - 20) / Math.max(460, target?.width ?? 0));
  const scale = mobile && fit && !expanded ? Math.max(fit, zoom ?? autoZoom) : fit;
  const frameWidth =
    compactHeight !== null
      ? COMPACT_WINDOW_WIDTH
      : expanded && scale
        ? Math.floor(bounds.width / scale)
        : width;
  const frameHeight =
    compactHeight ?? (expanded && scale ? Math.floor(bounds.height / scale) : height);
  const centerX = target ? target.left + target.width / 2 : frameWidth / 2;
  const centerY = target ? target.top + target.height / 2 : frameHeight / 2;

  useEffect(() => {
    const container = stage.current!;
    const observer = new ResizeObserver(([entry]) => {
      const bounds = entry.contentRect;
      setBounds({ width: bounds.width, height: bounds.height });
      if (!bounds.width || !bounds.height) {
        setTour("idle");
        setCompactHeight(null);
        setWindowState("open");
        setMaximized(false);
        setGuide(undefined);
      }
    });
    observer.observe(container);
    function receive(event: MessageEvent) {
      if (
        event.origin !== location.origin ||
        !frame.current ||
        event.source !== frame.current.contentWindow
      )
        return;
      const message = event.data;
      switch (message?.type) {
        case "cosmo:window":
          switch (message.action) {
            case "maximize":
              setMaximized((value) => !value);
              break;
            case "minimize":
              setWindowState("minimized");
              break;
            case "close":
              // Discard the iframe, but keep the stage and guide exactly where they are.
              setWindowState("closed");
              break;
          }
          break;
        case "cosmo:fitted-height":
          if (Number.isFinite(message.height) && message.height > 0)
            setHeight(Math.round(message.height));
          break;
        case "cosmo:compact-height":
          if (message.height === null) setCompactHeight(null);
          else if (Number.isFinite(message.height) && message.height > 0)
            setCompactHeight(Math.ceil(message.height));
          break;
        case "cosmo:guide":
          if (message.guide && Object.hasOwn(steps, message.guide.step))
            setGuide(message.guide);
          break;
        case "cosmo:started":
          setTour("active");
          window.dispatchEvent(new Event("cosmo:started"));
          break;
        case "cosmo:skip":
          setTour("idle");
          setGuide(undefined);
          break;
        case "cosmo:complete":
          setTour("done");
          setGuide(undefined);
          if (mobile) container.closest("dialog")?.close();
          window.dispatchEvent(new Event("cosmo:complete"));
          document
            .getElementById("platform-downloads")
            ?.scrollIntoView({ block: "nearest" });
          break;
      }
    }
    window.addEventListener("message", receive);
    return () => {
      observer.disconnect();
      window.removeEventListener("message", receive);
    };
  }, [mobile]);

  // Pan to the target on a step or zoom change, leaving manual swipes alone.
  useEffect(() => {
    const viewport = stage.current;
    if (!mobile || !viewport || !scale) return;
    const animation = requestAnimationFrame(() => {
      viewport.scrollTo({
        left: centerX * scale - viewport.clientWidth / 2,
        top: centerY * scale - viewport.clientHeight / 2,
      });
    });
    return () => cancelAnimationFrame(animation);
  }, [mobile, scale, centerX, centerY]);

  function restore() {
    if (windowState === "closed") {
      setCompactHeight(null);
      setMaximized(false);
      setGuide(undefined);
      setTour("idle");
      setZoom(undefined);
    }
    setWindowState("open");
  }

  function send(action: GuideAction) {
    if (windowState === "closed") return;
    if (!open) restore();
    // A page reload can overtake the asynchronous message to the frame.
    if (action === "skip") rememberTutorial("skip");
    frame.current?.contentWindow?.postMessage(
      { type: "cosmo:action", action, step: guide?.step },
      location.origin,
    );
  }

  function replay() {
    if (!open) restore();
    const demo = frame.current?.contentWindow;
    if (!demo) return;
    demo.focus();
    demo.postMessage({ type: "cosmo:replay" }, location.origin);
  }

  const step = guide?.step;
  const [index, title, description, label] = steps[step ?? "welcome"];
  const active = tour === "active" && guide;
  return (
    <>
      {mobile && (
        <div className="flex items-center gap-2 border-b border-white/15 px-3 py-2">
          <strong className="mr-auto text-base">Cosmo demo</strong>
          <Button
            aria-label="Zoom out"
            size="icon"
            variant="secondary"
            disabled={!open || expanded || scale <= fit}
            onClick={() => setZoom(Math.max(fit, scale - 0.15))}
            icon="minus"
          />
          <Button
            variant="secondary"
            aria-label="Fit demo to screen"
            disabled={!open || expanded}
            onClick={() => setZoom(0)}
          >
            Fit · {Math.round(scale * 100)}%
          </Button>
          <Button
            aria-label="Zoom in"
            size="icon"
            variant="secondary"
            disabled={!open || expanded || scale >= 1.5}
            onClick={() => setZoom(Math.min(1.5, scale + 0.15))}
            icon="plus"
          />
          <Button
            aria-label="Close demo"
            size="icon"
            variant="ghost"
            icon="close"
            onClick={() => stage.current?.closest("dialog")?.close()}
          />
        </div>
      )}
      <div
        data-maximized={expanded}
        className={
          mobile || expanded
            ? "relative flex min-h-0 w-full flex-1"
            : "relative flex min-h-0 w-full shrink"
        }
        style={
          mobile || expanded ? undefined : { maxWidth: width, aspectRatio: width / height }
        }
      >
        <RippleBackground />
        <div
          ref={stage}
          data-demo-stage=""
          className={
            mobile
              ? "absolute inset-0 flex overflow-auto overscroll-contain"
              : "absolute inset-0 flex"
          }
        >
          {scale > 0 && windowState !== "closed" && (
            <DemoWindow
              frame={frame}
              width={frameWidth}
              height={frameHeight}
              scale={scale}
              maximized={expanded}
              minimized={!open}
            />
          )}
        </div>
        {!open && (
          <div className="absolute inset-0 grid place-items-center">
            <Button
              variant="secondary"
              icon="desktop"
              label={windowState === "closed" ? "Reopen demo" : "Restore window"}
              onClick={restore}
            />
          </div>
        )}
      </div>
      <section
        aria-label="Interactive demo"
        data-step={active ? step : undefined}
        className={
          mobile
            ? "relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-card p-4"
            : "relative z-20 mt-4 flex w-full max-w-full shrink-0 items-center gap-4 rounded-xl border border-border bg-card/90 p-3 shadow-lg"
        }
        style={mobile || expanded ? undefined : { maxWidth: Math.max(600, scale * width) }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && active) {
            event.preventDefault();
            send("skip");
          }
        }}
      >
        {active && index > 0 && (
          <Badge
            variant="outline"
            label={`Step ${index} of ${steps.history[0]}`}
            className="h-7 px-2.5"
          />
        )}
        <div
          className={mobile ? "min-w-0 flex-1" : "min-w-0 flex-1 px-1"}
          aria-live="polite"
          aria-atomic
        >
          {active && (
            <h2 className="text-[max(1rem,14px)] font-medium leading-snug text-foreground">
              {title}
            </h2>
          )}
          <p className="text-[max(0.875rem,12px)] leading-normal text-white/65">
            {active
              ? description
              : tour === "done"
                ? "Tutorial complete. Choose a desktop installer for real downloads."
                : mobile
                  ? "Sample media only. Zoom and swipe to explore."
                  : "Interactive demo with sample media. Install Cosmo for real downloads."}
          </p>
        </div>
        {active ? (
          <div
            className="flex shrink-0 items-center gap-2 max-lg:w-full max-[360px]:gap-1"
            onMouseDown={(event) => {
              if (step === "choose") event.preventDefault();
            }}
          >
            <Button
              variant="ghost"
              className="mr-auto text-white/65"
              disabled={windowState === "closed"}
              onClick={() => send("skip")}
            >
              Skip tutorial
            </Button>
            {index > 0 && step !== "progress" && step !== "history" && (
              <Button
                variant="secondary"
                disabled={windowState === "closed"}
                onClick={() => send("back")}
              >
                Back
              </Button>
            )}
            {label && (
              <Button
                className="cosmo-guide-next"
                disabled={windowState === "closed"}
                onClick={() => send("next")}
              >
                {step === "trim" && guide.fullLength ? "Use first 30s" : label}
              </Button>
            )}
          </div>
        ) : (
          <Button
            variant="secondary"
            icon="reload"
            onClick={replay}
            label="Replay tutorial"
          />
        )}
      </section>
    </>
  );
}

export function MobileDemo() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const desktop = matchMedia("(min-width: 64rem)");
    const close = () => {
      if (desktop.matches) dialog.current?.close();
    };
    desktop.addEventListener("change", close);
    close();
    return () => desktop.removeEventListener("change", close);
  }, [open]);
  return (
    <div className="lg:hidden">
      <Button
        label="Try demo"
        icon="play"
        variant="secondary"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      />
      <dialog
        ref={dialog}
        aria-label="Try Cosmo Downloader"
        className="fixed inset-0 isolate overflow-clip h-dvh max-h-none w-screen max-w-none flex-col bg-gray-950 p-0 text-white open:flex backdrop:bg-black"
        onClose={() => setOpen(false)}
      >
        {open && <AppDemo mobile />}
      </dialog>
    </div>
  );
}
