"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { SPRING_LIQUID } from "@/lib/motion";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * A selection indicator that travels between the items of a tab strip.
 *
 * The obvious way to build this is Framer's `layoutId`, which matches two
 * elements across a re-render and interpolates between them. That is what this
 * was written as first, and it silently did nothing: the element mounted, the
 * pill appeared in its new place, and no projection node was ever created.
 * Measured over ten consecutive frames after a click, the indicator's computed
 * transform was `none` throughout, so it was teleporting, not animating.
 * Layout projection appears not to engage under this project's
 * framer-motion 11 / React 19 pairing.
 *
 * So the geometry is measured here instead. The container reports the box of
 * whichever child is flagged active, and a single indicator element is sprung
 * to it. The indicator is never unmounted and re-mounted, which is what makes
 * the selection read as one object moving rather than a highlight being
 * switched off here and on over there - the same outcome `layoutId` promises,
 * without depending on it.
 */

export type TravellerBox = { left: number; width: number };

/**
 * Measures the active child of a strip.
 *
 * Reads on layout effect rather than in an effect, so the first paint after a
 * selection change already has the correct target and the indicator never
 * flashes at a stale position. Re-measures on resize, because the strip is
 * inline-flex and its items reflow with the viewport and with their own
 * content (a tab's count badge appears once the case data arrives, which
 * widens the tab underneath the indicator).
 */
export function useTravellingIndicator<T extends HTMLElement = HTMLDivElement>(
  activeKey: string | number | null,
) {
  const containerRef = React.useRef<T | null>(null);
  const [box, setBox] = React.useState<TravellerBox | null>(null);

  React.useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const target = el.querySelector<HTMLElement>("[data-traveller='active']");
      if (!target) {
        setBox(null);
        return;
      }
      const container = el.getBoundingClientRect();
      const item = target.getBoundingClientRect();
      // An absolutely positioned child resolves `left: 0` against the padding
      // box, so the container's own border has to come out of the offset or
      // the indicator sits one border-width to the right of its target.
      const borderLeft = parseFloat(getComputedStyle(el).borderLeftWidth) || 0;
      const next = {
        left: item.left - container.left - borderLeft,
        width: item.width,
      };
      setBox((prev) =>
        prev && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.width - next.width) < 0.5
          ? prev
          : next,
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [activeKey]);

  return { containerRef, box };
}

/**
 * The travelling element itself.
 *
 * Both position and width are sprung, so the indicator does not merely slide -
 * it reshapes as it goes, stretching toward a wider option and drawing in
 * toward a narrower one. That continuous change of shape in flight is what
 * reads as liquid; a fixed-width box sliding along reads as a rigid tile.
 *
 * The spring is deliberately under-damped (ratio near 0.64), so the indicator
 * runs slightly past its target and settles back. Measured on a four-option
 * control, it overshoots by about three pixels before coming to rest. An
 * indicator's whole job is to show movement between two places, and that
 * settle is what makes the trip read as one object arriving rather than a
 * highlight being switched off here and on over there.
 *
 * An earlier revision also squashed the element along its axis of travel.
 * That was dropped: the indicator carries a one-pixel border, and scaling it
 * horizontally thickened the vertical edges while the horizontal ones stayed
 * put, so the stretch was visible as a border-weight glitch rather than as
 * momentum.
 */
export function TravellingIndicator({
  box,
  className,
  children,
}: {
  box: TravellerBox | null;
  className?: string;
  children?: React.ReactNode;
}) {
  const reduced = usePrefersReducedMotion();

  if (!box) return null;

  return (
    <motion.span
      aria-hidden
      // `initial={false}` so the indicator does not fly in from the origin on
      // first paint; it should simply be where the selection already is.
      initial={false}
      animate={{ x: box.left, width: box.width }}
      transition={reduced ? { duration: 0 } : SPRING_LIQUID}
      style={{ left: 0 }}
      className={cn("pointer-events-none absolute", className)}
    >
      {children}
    </motion.span>
  );
}
