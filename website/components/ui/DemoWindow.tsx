"use client";

import { motion, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useState, type RefObject } from "react";

const spring = { stiffness: 360, damping: 26, mass: 1 };

type Props = {
  frame: RefObject<HTMLIFrameElement | null>;
  width: number;
  height: number;
  scale: number;
  maximized: boolean;
  minimized: boolean;
};

export default function DemoWindow({
  frame,
  width,
  height,
  scale,
  maximized,
  minimized,
}: Props) {
  const [doc, setDoc] = useState<Document | null>(null);
  const x = useSpring(0, spring);
  const y = useSpring(0, spring);
  const reduce = useReducedMotion();

  useEffect(() => {
    doc?.defaultView?.postMessage(
      { type: "cosmo:maximized", value: maximized },
      location.origin,
    );
  }, [doc, maximized]);

  // Rebind on Replay, which swaps the iframe document without remounting its element.
  useEffect(() => {
    const view = doc?.defaultView;
    if (!doc || !view || minimized) return;
    let drag: { id: number; node: HTMLElement; left: number; top: number } | undefined;

    function down(event: PointerEvent) {
      if (drag || event.button !== 0 || !event.isPrimary) return;
      // The target belongs to the frame's realm, so instanceof Element in the
      // host page would reject it. Keep the app's actual controls clickable.
      const el = event.target as Element | null;
      const node = el?.closest<HTMLElement>('[data-slot="app-header"] header');
      if (
        !node ||
        el?.closest(
          'button, input, a, [data-slot="input-group"], [role="listbox"], [data-window-controls]',
        )
      )
        return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      node.dataset.dragging = "";
      x.stop();
      y.stop();
      // Screen coordinates stay stable while the scaled frame moves under the pointer.
      drag = {
        id: event.pointerId,
        node,
        left: event.screenX - x.get(),
        top: event.screenY - y.get(),
      };
    }

    function move(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.id) return;
      x.jump(event.screenX - drag.left);
      y.jump(event.screenY - drag.top);
    }

    function release(event?: PointerEvent) {
      if (!drag || (event && event.pointerId !== drag.id)) return;
      const { node, id } = drag;
      drag = undefined;
      delete node.dataset.dragging;
      if (node.hasPointerCapture(id)) node.releasePointerCapture(id);
      for (const axis of [x, y]) {
        if (reduce) axis.jump(0);
        else axis.set(0);
      }
    }
    const reset = () => release();
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    doc.addEventListener("pointerdown", down, options);
    doc.addEventListener("pointermove", move, options);
    doc.addEventListener("pointerup", release, options);
    doc.addEventListener("pointercancel", release, options);
    doc.addEventListener("lostpointercapture", release, options);
    view.addEventListener("blur", reset, options);
    view.addEventListener("pagehide", reset, options);
    return () => {
      controller.abort();
      reset();
    };
  }, [doc, minimized, reduce, x, y]);

  return (
    <motion.div
      data-demo-window=""
      className="cosmo-window relative z-10 m-auto shrink-0"
      style={{
        x,
        y,
        width: scale * width,
        height: scale * height,
        visibility: minimized ? "hidden" : "visible",
      }}
      inert={minimized}
    >
      <iframe
        ref={frame}
        title="Cosmo Downloader interactive demo"
        src="/cosmo-demo/index.html"
        allow="clipboard-read 'none'; clipboard-write 'none'"
        referrerPolicy="no-referrer"
        width={width}
        height={height}
        className="absolute inset-0 origin-top-left max-w-none bg-transparent scheme-dark"
        style={{ transform: `scale(${scale})` }}
        onLoad={(event) => setDoc(event.currentTarget.contentDocument)}
      />
    </motion.div>
  );
}
