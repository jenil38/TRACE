"use client";

import * as React from "react";
import { useIsTouch, usePrefersReducedMotion } from "@/hooks";

/**
 * Viewfinder focus brackets, desktop only.
 *
 * The pointer itself is a real CSS cursor - a machinist's crosshair, defined in
 * globals.css, so it has zero lag. This layer draws the commentary: four corner
 * brackets that sit loosely around the crosshair and *snap to the bounding box*
 * of whatever can be acted on, the way a camera's autofocus boxes lock onto a
 * subject. Lag is correct here; a focus system that arrived instantly would
 * read as a highlight rather than as an instrument finding its target.
 *
 * This replaces the previous lightning trail. A trail decorates the pointer's
 * past; brackets describe the interface's present - which of the hundred things
 * on a dense screen the pointer currently means.
 *
 * States are declared on elements with `data-cursor="…"`. The vocabulary is
 * deliberately about *what the thing is*, not what gesture is available: an
 * element says it is a document, and the cursor decides that documents open.
 *
 * Nothing renders on touch devices. Under prefers-reduced-motion the brackets
 * still track and still snap - they simply stop interpolating, because the
 * information (what is focused) is not the decoration (the travel).
 */

type CursorState =
  | "default"
  | "graph"
  | "document"
  | "evidence"
  | "relationship"
  | "compare"
  | "drag"
  | "focus"
  | "resize";

const LABEL: Partial<Record<CursorState, string>> = {
  graph: "orbit",
  document: "open",
  evidence: "inspect",
  relationship: "trace",
  compare: "compare",
  drag: "drag",
  focus: "focus",
};

/** What counts as a target worth locking onto. */
const INTERACTIVE =
  "a[href],button,[role='button'],[role='tab'],[role='switch'],[role='menuitem'],[role='option'],[role='checkbox'],[role='radio'],summary,select,label[for],[data-cursor]";

/** Idle box size, when the pointer is over nothing in particular. */
const IDLE = 26;
/** Breathing room between a locked target's edge and the brackets. */
const PAD = 5;
/** A target wider or taller than this is not a control; the brackets stay idle
 *  rather than framing a whole panel, which would read as a selection. */
const MAX_LOCK = 560;

export function CursorProvider({ children }: { children: React.ReactNode }) {
  const isTouch = useIsTouch();

  return (
    <>
      {children}
      {!isTouch && <Viewfinder />}
    </>
  );
}

function Viewfinder() {
  const reduced = usePrefersReducedMotion();
  const frameRef = React.useRef<HTMLDivElement>(null);
  const labelRef = React.useRef<HTMLSpanElement>(null);
  const [label, setLabel] = React.useState<string | null>(null);

  React.useEffect(() => {
    document.documentElement.dataset.cursor = "custom";
    return () => {
      delete document.documentElement.dataset.cursor;
    };
  }, []);

  React.useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    // Current and target geometry, in viewport pixels. Kept out of React: this
    // updates every frame, and a setState per frame on a layer that sits above
    // the whole application is how a cursor effect becomes a jank report.
    let x = -200, y = -200, w = IDLE, h = IDLE;
    let tx = -200, ty = -200, tw = IDLE, th = IDLE;
    let locked = false;
    let visible = false;
    let raf = 0;

    const write = () => {
      frame.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      frame.style.width = `${w}px`;
      frame.style.height = `${h}px`;
    };

    const tick = () => {
      // Position catches up faster than size, so the brackets appear to travel
      // to the target and then close on it, rather than growing in flight.
      const ease = locked ? 0.3 : 0.42;
      x += (tx - x) * ease;
      y += (ty - y) * ease;
      w += (tw - w) * (ease * 0.72);
      h += (th - h) * (ease * 0.72);
      write();
      raf =
        Math.abs(tx - x) + Math.abs(ty - y) + Math.abs(tw - w) + Math.abs(th - h) > 0.4
          ? requestAnimationFrame(tick)
          : 0;
    };

    const kick = () => {
      if (reduced) {
        x = tx; y = ty; w = tw; h = th;
        write();
        return;
      }
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (!visible) {
        visible = true;
        frame.style.opacity = "1";
      }

      const el = e.target instanceof Element ? e.target : null;
      const target = el?.closest<HTMLElement>(INTERACTIVE) ?? null;
      const state = (target?.dataset.cursor as CursorState | undefined) ?? "default";
      setLabel(LABEL[state] ?? null);

      const rect = target?.getBoundingClientRect();
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.width <= MAX_LOCK &&
        rect.height <= MAX_LOCK
      ) {
        locked = true;
        tx = rect.left - PAD;
        ty = rect.top - PAD;
        tw = rect.width + PAD * 2;
        th = rect.height + PAD * 2;
      } else {
        locked = false;
        tx = e.clientX - IDLE / 2;
        ty = e.clientY - IDLE / 2;
        tw = IDLE;
        th = IDLE;
      }
      frame.dataset.locked = String(locked);
      kick();
    };

    const onLeave = () => {
      visible = false;
      frame.style.opacity = "0";
      setLabel(null);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, [reduced]);

  // One bracket per corner. Borders rather than SVG so the thickness stays
  // exactly 1px at any device pixel ratio.
  const corner =
    "absolute size-[9px] border-accent transition-colors duration-fast";

  return (
    <div
      ref={frameRef}
      aria-hidden
      data-locked="false"
      style={{ opacity: 0 }}
      className="pointer-events-none fixed left-0 top-0 z-[9500] transition-opacity duration-base group"
    >
      <span className={`${corner} left-0 top-0 border-l border-t`} />
      <span className={`${corner} right-0 top-0 border-r border-t`} />
      <span className={`${corner} bottom-0 left-0 border-b border-l`} />
      <span className={`${corner} bottom-0 right-0 border-b border-r`} />

      {label && (
        <span
          ref={labelRef}
          className="absolute left-full top-full ml-2 mt-1.5 whitespace-nowrap border border-accent/30 bg-base/90 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.2em] text-accent backdrop-blur-sm"
        >
          {label}
        </span>
      )}
    </div>
  );
}
