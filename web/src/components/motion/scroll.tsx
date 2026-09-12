"use client";

import * as React from "react";
import {
  motion,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { cn } from "@/lib/utils";
import { EASE, SPATIAL } from "@/lib/motion";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * Scroll-linked motion.
 *
 * Everything in the product before this used `whileInView` - a binary trigger
 * that fires once when an element crosses the viewport. That is the right tool
 * for a list appearing, and the wrong one for narrative: it cannot express
 * "this happens *as* you move", which is the whole basis of scroll storytelling.
 *
 * All of it degrades to static under `prefers-reduced-motion`: the content
 * renders in its final state rather than its initial one, so nothing is hidden
 * from a user who has asked for less movement.
 */

/* ------------------------------------------------------------- progress -- */

/**
 * 0..1 progress of an element through the viewport.
 *
 * `offset` follows framer's convention: `["start end", "end start"]` means
 * 0 when the element's top hits the viewport bottom, 1 when its bottom hits the
 * viewport top - i.e. the full travel while any part of it is visible.
 */
export function useScrollProgress<T extends HTMLElement>(
  offset: ["start end", "end start"] | ["start start", "end start"] | ["start end", "end end"] = [
    "start end",
    "end start",
  ],
  options: { smooth?: boolean } = {},
) {
  const ref = React.useRef<T>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset });

  // Smoothing costs a spring per subscriber, so it is opt-in. Use it for camera
  // and parallax; skip it for anything that must track the finger exactly.
  const smoothed = useSpring(scrollYProgress, {
    stiffness: 90,
    damping: 26,
    mass: 0.6,
  });

  return {
    ref,
    progress: (options.smooth ? smoothed : scrollYProgress) as MotionValue<number>,
  };
}

/* ------------------------------------------------------------- parallax -- */

/**
 * Moves its children against the scroll at a fraction of the page rate.
 *
 * `depth` is the illusion's strength, not a pixel value: 0.1 is a distant
 * background, 0.4 is aggressive. Anything above ~0.5 stops reading as depth and
 * starts reading as lag.
 */
export function Parallax({
  children,
  depth = 0.15,
  axis = "y",
  className,
}: {
  children: React.ReactNode;
  depth?: number;
  axis?: "x" | "y";
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const { ref, progress } = useScrollProgress<HTMLDivElement>();

  // Travel is expressed in viewport units so the effect is consistent across
  // screen sizes - a fixed pixel offset is a strong effect on a laptop and an
  // invisible one on a 4K display.
  const distance = depth * 100;
  const shift = useTransform(progress, [0, 1], [`${distance}%`, `${-distance}%`]);

  if (reduced) {
    return (
      <div ref={ref} className={className}>
        {children}
      </div>
    );
  }

  return (
    <div ref={ref} className={cn("will-change-transform", className)}>
      <motion.div style={axis === "y" ? { y: shift } : { x: shift }}>
        {children}
      </motion.div>
    </div>
  );
}

/* ---------------------------------------------------------- mask reveal -- */

/**
 * Reveals content behind a wipe rather than fading it in.
 *
 * A fade says "this is arriving". A mask says "this is being uncovered", which
 * is the right verb for evidence - and it keeps the text at full contrast for
 * the whole transition instead of passing through an unreadable 40% state.
 */
export function MaskReveal({
  children,
  delay = 0,
  direction = "up",
  duration = SPATIAL.settle,
  className,
  once = true,
}: {
  children: React.ReactNode;
  delay?: number;
  direction?: "up" | "left";
  duration?: number;
  className?: string;
  once?: boolean;
}) {
  const reduced = usePrefersReducedMotion();

  if (reduced) return <div className={className}>{children}</div>;

  const hidden =
    direction === "up"
      ? "inset(100% 0% 0% 0%)"
      : "inset(0% 100% 0% 0%)";

  return (
    <motion.div
      className={className}
      initial={{ clipPath: hidden, opacity: 0 }}
      whileInView={{ clipPath: "inset(0% 0% 0% 0%)", opacity: 1 }}
      viewport={{ once, margin: "-12% 0px -12% 0px" }}
      transition={{ duration, ease: EASE.out, delay }}
    >
      {children}
    </motion.div>
  );
}

/* --------------------------------------------------------- scroll scene -- */

export interface ScrollSceneRenderProps {
  /** 0..1 through this scene. */
  progress: MotionValue<number>;
  /** True once the scene has been scrolled into. */
  active: boolean;
}

/**
 * A tall section whose inner content is pinned while the page scrolls past it.
 *
 * This is the unit of the landing narrative: each beat gets one of these, the
 * sticky child stays put for `height`, and the render prop receives progress so
 * the beat can animate against it.
 *
 * Under reduced motion the pin is dropped entirely - the content renders once,
 * at rest, in normal flow - because a pinned section is itself a motion effect.
 */
export function ScrollScene({
  children,
  height = "300vh",
  className,
  contentClassName,
  onProgress,
}: {
  children: (props: ScrollSceneRenderProps) => React.ReactNode;
  /** Total scroll distance the beat occupies. More = slower, more deliberate. */
  height?: string;
  className?: string;
  contentClassName?: string;
  /** Fires with a coarse 0..1 so a parent can drive non-motion state (the
   *  field, a step indicator) without subscribing to every frame. */
  onProgress?: (step: number) => void;
}) {
  const reduced = usePrefersReducedMotion();
  const { ref, progress } = useScrollProgress<HTMLDivElement>(
    ["start start", "end start"],
    { smooth: true },
  );
  const [active, setActive] = React.useState(false);

  React.useEffect(() => {
    if (reduced) {
      setActive(true);
      return;
    }
    let last = -1;
    return progress.on("change", (v) => {
      if (v > 0.02 && !active) setActive(true);
      // Coarse quantisation: a parent that reacts to every frame would defeat
      // the point of keeping this out of React state.
      const step = Math.round(v * 10) / 10;
      if (step !== last) {
        last = step;
        onProgress?.(step);
      }
    });
  }, [progress, onProgress, reduced, active]);

  if (reduced) {
    return (
      <section ref={ref} className={className}>
        <div className={contentClassName}>
          {children({ progress, active: true })}
        </div>
      </section>
    );
  }

  return (
    <section ref={ref} className={cn("relative", className)} style={{ height }}>
      <div
        className={cn(
          "sticky top-0 flex h-dvh items-center overflow-hidden",
          contentClassName,
        )}
      >
        {children({ progress, active })}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------- helpers --- */

/**
 * Maps scene progress onto a value that rises, holds, then falls - so a beat
 * can appear, sit still while it is read, and leave, from one scalar.
 */
export function useBeat(
  progress: MotionValue<number>,
  { enter = 0.15, hold = 0.55, exit = 0.9 }: { enter?: number; hold?: number; exit?: number } = {},
) {
  return useTransform(progress, [0, enter, hold, exit], [0, 1, 1, 0]);
}
