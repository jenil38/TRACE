"use client";

import * as React from "react";
import { AnimatePresence, motion, useMotionValue, useSpring } from "framer-motion";
import { useIsTouch, usePrefersReducedMotion } from "@/hooks";

/**
 * Context-aware cursor, desktop only.
 *
 * States are declared on elements with `data-cursor="…"`. The vocabulary is
 * deliberately about *what the thing is*, not what gesture is available: an
 * element says it is a document, and the cursor decides that documents open.
 * Naming states after gestures would put the interaction model in a hundred
 * call sites instead of one file.
 *
 * Native cursors are preserved on anything marked `data-cursor-native="true"`
 * (text inputs, resize handles) — overriding the OS resize cursor is a genuine
 * usability regression, so we don't.
 *
 * Disabled entirely on touch devices and under prefers-reduced-motion.
 */

type CursorState =
  | "default"
  | "graph"
  | "document"
  | "evidence"
  | "relationship"
  | "compare"
  | "drag"
  | "focus";

const LABEL: Record<CursorState, string | null> = {
  default: null,
  graph: "drag to orbit",
  document: "open",
  evidence: "inspect",
  relationship: "trace",
  compare: "compare",
  drag: "drag",
  focus: "focus",
};

export function CursorProvider({ children }: { children: React.ReactNode }) {
  const isTouch = useIsTouch();
  const reduced = usePrefersReducedMotion();
  const active = !isTouch && !reduced;

  return (
    <>
      {children}
      {active && <CustomCursor />}
    </>
  );
}

function CustomCursor() {
  const x = useMotionValue(-100);
  const y = useMotionValue(-100);
  const sx = useSpring(x, { stiffness: 900, damping: 46, mass: 0.35 });
  const sy = useSpring(y, { stiffness: 900, damping: 46, mass: 0.35 });

  const [state, setState] = React.useState<CursorState>("default");
  const [pressed, setPressed] = React.useState(false);
  const [visible, setVisible] = React.useState(false);
  const [interactive, setInteractive] = React.useState(false);

  React.useEffect(() => {
    document.documentElement.dataset.cursor = "custom";
    return () => {
      delete document.documentElement.dataset.cursor;
    };
  }, []);

  React.useEffect(() => {
    const onMove = (e: PointerEvent) => {
      x.set(e.clientX);
      y.set(e.clientY);
      if (!visible) setVisible(true);

      const el = e.target as HTMLElement | null;
      const ctx = el?.closest<HTMLElement>("[data-cursor]");
      const next = (ctx?.dataset.cursor as CursorState) || "default";
      setState(next);

      const clickable = el?.closest(
        "a,button,[role='button'],[role='tab'],[role='radio'],input,select,textarea,summary",
      );
      setInteractive(Boolean(clickable));
    };

    const onDown = () => setPressed(true);
    const onUp = () => setPressed(false);
    const onLeave = () => setVisible(false);

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    document.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, [x, y, visible]);

  const label = LABEL[state];
  const size = state === "default" ? (interactive ? 26 : 8) : 34;

  return (
    <motion.div
      aria-hidden
      className="pointer-events-none fixed left-0 top-0 z-[100] mix-blend-difference"
      style={{ x: sx, y: sy, opacity: visible ? 1 : 0 }}
    >
      <motion.div
        className="absolute rounded-full border border-white/85"
        animate={{
          width: size,
          height: size,
          x: -size / 2,
          y: -size / 2,
          scale: pressed ? 0.82 : 1,
          backgroundColor:
            state === "default" && !interactive
              ? "rgba(255,255,255,0.9)"
              : "rgba(255,255,255,0)",
        }}
        transition={{ type: "spring", stiffness: 520, damping: 34 }}
      />
      <AnimatePresence>
        {label && (
          <motion.span
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 2 }}
            transition={{ duration: 0.14 }}
            className="absolute left-6 top-3 whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.12em] text-white"
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
