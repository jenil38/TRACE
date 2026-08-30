"use client";

import * as React from "react";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * A pendant lamp with a pull cord, for the sign-in screen.
 *
 * Drag the cord down and release to toggle the light, the way a real one works.
 * The cord follows the pointer, springs back on release, and the lamp only
 * switches when the pull passes a threshold — so a small accidental drag does
 * nothing, which is what makes it feel like a physical switch rather than a
 * button wearing a costume.
 *
 * Accessibility is not bolted on:
 *
 * - The cord is a real `<button>` with `role="switch"` and `aria-checked`, so it
 *   is reachable by keyboard and announced as a control with a state. Enter and
 *   Space toggle it — dragging is an enhancement, never the only route.
 * - Under `prefers-reduced-motion` the cord does not animate and the light
 *   cross-fades instead of swinging.
 * - The lamp is decorative in the sense that *nothing* depends on it: the form
 *   is fully usable with the light off, so this cannot trap anyone.
 */

const PULL_THRESHOLD = 46;

export function PullLamp({
  lit,
  onToggle,
  className,
}: {
  lit: boolean;
  onToggle: (next: boolean) => void;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();

  // Raw pointer displacement, and the springy value the cord actually renders
  // at. Separating them is what lets the cord overshoot slightly on release.
  const pull = useMotionValue(0);
  const cordY = useSpring(pull, { stiffness: 260, damping: 18, mass: 0.6 });
  const cordStretch = useTransform(cordY, (v) => 1 + Math.min(v, 90) / 300);

  const [dragging, setDragging] = React.useState(false);

  const release = React.useCallback(() => {
    setDragging(false);
    if (pull.get() >= PULL_THRESHOLD) onToggle(!lit);
    pull.set(0);
  }, [lit, onToggle, pull]);

  // Pointer is tracked on the window so a fast drag that leaves the cord still
  // completes — otherwise the lamp feels broken exactly when pulled hard.
  React.useEffect(() => {
    if (!dragging) return;
    const startY = pull.get();
    let originY: number | null = null;

    const move = (e: PointerEvent) => {
      originY ??= e.clientY;
      pull.set(Math.max(0, Math.min(110, startY + e.clientY - originY)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release, { once: true });
    window.addEventListener("pointercancel", release, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [dragging, pull, release]);

  return (
    <div
      className={cn("pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center", className)}
      aria-hidden={false}
    >
      <div className="relative flex flex-col items-center">
        {/* flex — the wire the lamp hangs from */}
        <div className="h-10 w-px bg-gradient-to-b from-transparent to-line-strong sm:h-14" />

        {/* shade */}
        <div className="relative">
          <motion.div
            animate={
              reduced
                ? undefined
                : { rotate: dragging ? [0, -1.2, 1.2, 0] : 0 }
            }
            transition={{ duration: 1.6, ease: "easeOut" }}
            className="relative"
            style={{ transformOrigin: "50% -64px" }}
          >
            <svg width="86" height="52" viewBox="0 0 86 52" fill="none" aria-hidden>
              {/* Cone. Drawn rather than sourced so it matches the product's
                  line weights instead of looking like clip art. */}
              <path
                d="M43 3 L80 44 Q80 48 76 48 L10 48 Q6 48 6 44 Z"
                className={cn(
                  "transition-colors duration-500",
                  lit ? "fill-surface-4" : "fill-surface-2",
                )}
                stroke="currentColor"
                strokeWidth="1.1"
                strokeLinejoin="round"
                style={{ color: "hsl(var(--line-strong))" }}
              />
              {/* bulb */}
              <circle
                cx="43"
                cy="42"
                r="5.5"
                className={cn("transition-all duration-500", lit ? "opacity-100" : "opacity-25")}
                style={{ fill: lit ? "hsl(var(--signal-warm))" : "hsl(var(--line-strong))" }}
              />
            </svg>

            {/* Light cone. Pure CSS: a WebGL light for one decorative lamp would
                be an entire renderer for an effect a gradient does better. */}
            <div
              className={cn(
                "pointer-events-none absolute left-1/2 top-[46px] -translate-x-1/2",
                "transition-opacity duration-700 ease-out",
                lit ? "opacity-100" : "opacity-0",
              )}
              style={{
                width: 520,
                height: 480,
                background:
                  "radial-gradient(58% 74% at 50% 0%, hsl(var(--signal-warm) / 0.20), transparent 72%)",
                clipPath: "polygon(43% 0%, 57% 0%, 100% 100%, 0% 100%)",
              }}
            />
            <div
              className={cn(
                "pointer-events-none absolute left-1/2 top-[40px] size-24 -translate-x-1/2 rounded-full blur-2xl",
                "transition-opacity duration-700",
                lit ? "opacity-70" : "opacity-0",
              )}
              style={{ background: "hsl(var(--signal-warm) / 0.5)" }}
            />
          </motion.div>

          {/* cord */}
          <motion.div
            style={reduced ? undefined : { y: cordY }}
            className="pointer-events-auto absolute left-1/2 top-[48px] -translate-x-1/2"
          >
            <motion.div
              style={reduced ? undefined : { scaleY: cordStretch, transformOrigin: "top" }}
              className="mx-auto h-14 w-px bg-line-strong"
            />
            <button
              type="button"
              role="switch"
              aria-checked={lit}
              aria-label={lit ? "Turn the lamp off" : "Turn the lamp on"}
              onPointerDown={(e) => {
                if (reduced) return;
                e.preventDefault();
                setDragging(true);
              }}
              onClick={() => {
                // Fires for keyboard activation and for taps that never became
                // a drag. `dragging` is already false by release() here.
                if (!dragging) onToggle(!lit);
              }}
              className={cn(
                "mx-auto block size-3 cursor-grab touch-none rounded-full border transition-colors active:cursor-grabbing",
                "focus-visible:outline-none",
                lit
                  ? "border-signal-warm/60 bg-signal-warm/70"
                  : "border-line-strong bg-surface-4 hover:bg-surface-3",
              )}
            />
          </motion.div>
        </div>

        <p className="pointer-events-none mt-20 select-none font-mono text-[10px] uppercase tracking-[0.14em] text-ink-tertiary/60">
          {lit ? "" : "pull the cord"}
        </p>
      </div>
    </div>
  );
}
