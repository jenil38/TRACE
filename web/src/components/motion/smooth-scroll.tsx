"use client";

import * as React from "react";
import Lenis from "lenis";
import { usePrefersReducedMotion } from "@/hooks";

/** Clears the sticky landing header, matching `scroll-padding-top` in CSS. */
const ANCHOR_OFFSET = 80;

/**
 * Inertial scrolling for the marketing surface.
 *
 * Native wheel scrolling moves the page in discrete jumps - three or four
 * chunky steps per flick - which is fine for a document and wrong for a page
 * whose hero dissolves and whose scenes are keyed to scroll position. Those
 * animations are sampled from the scroll offset, so a stepped offset produces
 * stepped animation no matter how smooth the easing underneath is. Lenis
 * interpolates the offset between those steps, which smooths the page and
 * everything driven by it at once.
 *
 * It runs on the landing page only, and deliberately not in the product. The
 * product shell is `h-dvh overflow-hidden`: the window there never scrolls,
 * and every scrolling region is a panel inside it - the evidence rail, the
 * document viewer, the chunk list. Lenis intercepts wheel events at the
 * document level, so applying it there would put a layer of interpolation
 * between the pointer and 37 scroll containers that want to respond exactly.
 * An investigator dragging through a 40-page PDF wants the scroll position
 * they asked for, not a eased approach to it.
 *
 * Lenis drives the real document scroll rather than transforming a wrapper, so
 * `position: sticky`, anchor links, scroll restoration and Framer's
 * `useScroll` all keep working untouched.
 */
export function SmoothScroll() {
  const reduced = usePrefersReducedMotion();

  React.useEffect(() => {
    // Reduced motion means *no* invented motion. Interpolating the scroll
    // offset is exactly that: the page keeps moving after the input stops.
    if (reduced) return;

    const lenis = new Lenis({
      // ~0.9s to settle. Long enough to read as weight, short enough that a
      // deliberate scroll to a section does not feel like it is resisting.
      duration: 0.9,
      // Exponential ease-out: moves immediately on input, then decays. A
      // symmetric curve would lag at the start, which reads as input delay
      // rather than momentum.
      easing: (t: number) => 1 - Math.pow(1 - t, 4),
      // Touch devices already have inertial scrolling in hardware; layering a
      // second model on top fights the platform and feels slippery.
      smoothWheel: true,
      syncTouch: false,
      // Lenis owns the scroll position, so a native jump from an in-page
      // anchor is immediately overwritten by its rAF loop and the link does
      // nothing. Handing anchors to Lenis is what keeps the landing nav
      // (How it works / Architecture / Evaluation / Security) working, and
      // it eases to the target instead of jumping.
      anchors: { offset: -ANCHOR_OFFSET },
    });

    let frame = 0;
    const raf = (time: number) => {
      lenis.raf(time);
      frame = requestAnimationFrame(raf);
    };
    frame = requestAnimationFrame(raf);

    return () => {
      cancelAnimationFrame(frame);
      lenis.destroy();
    };
  }, [reduced]);

  return null;
}
