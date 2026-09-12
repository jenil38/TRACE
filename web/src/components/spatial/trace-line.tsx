"use client";

import * as React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { EASE, SPATIAL } from "@/lib/motion";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * Draws the line from a claim to the evidence it rests on.
 *
 * When a citation is hovered or focused, a curve connects the chip to the
 * document surface it points at. The relationship already exists in the data -
 * this makes it visible without requiring a click, so an analyst can sweep a
 * set of citations and see where each one lands.
 *
 * Implementation notes that matter:
 *
 * - Anchors register themselves by id; the overlay never queries the DOM by
 *   selector. A selector-based version breaks silently the moment a class name
 *   changes, and this is decoration for a correctness feature - it must fail
 *   invisibly rather than throw.
 * - Positions are read on demand, not stored. Rails resize and panes scroll;
 *   cached coordinates would draw lines to where things used to be.
 * - The overlay is `pointer-events: none` and `aria-hidden`. Nothing here is
 *   the only route to information - the citation chip is still a real link.
 */

type Rect = { x: number; y: number; w: number; h: number };

interface TraceContext {
  register: (id: string, el: HTMLElement | null) => void;
  setActive: (from: string | null, to?: string | null) => void;
}

const Ctx = React.createContext<TraceContext>({
  register: () => {},
  setActive: () => {},
});

export function useTrace() {
  return React.useContext(Ctx);
}

/**
 * Marks an element as a trace endpoint.
 *
 *   <TraceAnchor id={`cite-${c.id}`}> … </TraceAnchor>
 *   <TraceAnchor id={`doc-${documentId}`}> … </TraceAnchor>
 */
export function TraceAnchor({
  id,
  children,
  className,
  as: Tag = "span",
}: {
  id: string;
  children: React.ReactNode;
  className?: string;
  as?: "span" | "div" | "li";
}) {
  const { register } = useTrace();
  const ref = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    register(id, ref.current);
    return () => register(id, null);
  }, [id, register]);

  return React.createElement(
    Tag,
    { ref: ref as React.Ref<never>, className, "data-trace-anchor": id },
    children,
  );
}

export function TraceProvider({ children }: { children: React.ReactNode }) {
  const reduced = usePrefersReducedMotion();
  const anchors = React.useRef(new Map<string, HTMLElement>());
  const [pair, setPair] = React.useState<[string, string] | null>(null);
  const [path, setPath] = React.useState<string | null>(null);

  const register = React.useCallback((id: string, el: HTMLElement | null) => {
    if (el) anchors.current.set(id, el);
    else anchors.current.delete(id);
  }, []);

  const setActive = React.useCallback((from: string | null, to?: string | null) => {
    setPair(from && to ? [from, to] : null);
  }, []);

  // Recomputed on every frame the line is visible: cheap (two getBoundingClientRect
  // calls) and correct while a pane is being dragged or scrolled.
  React.useEffect(() => {
    if (!pair) {
      setPath(null);
      return;
    }
    let raf = 0;
    const draw = () => {
      const a = anchors.current.get(pair[0]);
      const b = anchors.current.get(pair[1]);
      if (!a || !b) {
        setPath(null);
        return;
      }
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const from: Rect = { x: ra.left, y: ra.top, w: ra.width, h: ra.height };
      const to: Rect = { x: rb.left, y: rb.top, w: rb.width, h: rb.height };

      const x1 = from.x + from.w / 2;
      const y1 = from.y + from.h / 2;
      const x2 = to.x + to.w / 2;
      const y2 = to.y + to.h / 2;
      // Horizontal control points: the rails sit left and right of the centre,
      // so a horizontally-biased curve reads as "across the workspace" rather
      // than as an arbitrary swoop.
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
      setPath(`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`);
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [pair]);

  return (
    <Ctx.Provider value={{ register, setActive }}>
      {children}
      <svg
        aria-hidden
        className="pointer-events-none fixed inset-0 z-30 h-full w-full"
      >
        <AnimatePresence>
          {path && (
            <motion.path
              key="trace"
              d={path}
              fill="none"
              stroke="hsl(var(--accent))"
              strokeWidth={1.25}
              strokeLinecap="round"
              initial={reduced ? { opacity: 0.8 } : { pathLength: 0, opacity: 0 }}
              animate={reduced ? { opacity: 0.8 } : { pathLength: 1, opacity: 0.8 }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              transition={{ duration: SPATIAL.approach, ease: EASE.out }}
            />
          )}
        </AnimatePresence>
      </svg>
    </Ctx.Provider>
  );
}
