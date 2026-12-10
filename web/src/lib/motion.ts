import type { Transition, Variants } from "framer-motion";

/**
 * Motion tokens (docs/14-motion-system.md).
 * Every animation in the product draws from this file. Ad-hoc durations are a
 * review failure - the vocabulary has to stay small to stay coherent.
 */

export const DUR = {
  instant: 0.08,
  fast: 0.14,
  base: 0.22,
  slow: 0.38,
  deliberate: 0.62,
} as const;

export const EASE = {
  out: [0.22, 1, 0.36, 1],
  inOut: [0.65, 0, 0.35, 1],
  in: [0.55, 0, 1, 0.45],
  precise: [0.4, 0, 0.2, 1],
} as const;

export const SPRING: Transition = {
  type: "spring",
  stiffness: 320,
  damping: 34,
  mass: 0.9,
};

export const SPRING_SOFT: Transition = {
  type: "spring",
  stiffness: 180,
  damping: 26,
  mass: 1,
};

/**
 * The travelling indicator under a set of tabs.
 *
 * Deliberately under-damped. `SPRING` is tuned to arrive and stop, which is
 * right for a panel: an overshooting panel reads as a physics toy. An
 * indicator is the opposite case - it is a single small object whose entire
 * job is to show *movement between two places*, and a tiny overshoot at the
 * end is what makes it read as one continuous thing flowing across rather than
 * a highlight being switched off here and on over there.
 *
 * Damping ratio lands near 0.69: enough overshoot to be felt, not enough to
 * wobble. Width is sprung on the same curve, so the indicator reshapes as it
 * travels rather than sliding at a fixed size.
 */
export const SPRING_LIQUID: Transition = {
  type: "spring",
  stiffness: 360,
  damping: 26,
  mass: 1,
};

/* --------------------------------------------------------- spatial tier -- */

/**
 * The second vocabulary.
 *
 * `DUR` above is tuned for utility: a table row appearing, a toast, a route
 * change. Those want to be over before you notice them. Cinematic beats want
 * the opposite - long enough to read as camera movement rather than as a
 * property changing. Using one vocabulary for both is why the landing page
 * felt like a dashboard: a 24ms stagger is invisible as choreography.
 *
 * Reach for SPATIAL only where depth or narrative is the point. Everything
 * inside a working screen stays on DUR.
 */
export const SPATIAL = {
  approach: 0.55,
  settle: 0.9,
  drift: 1.4,
} as const;

/** Damped, never bouncy - an overshoot on a panel reads as a physics toy. */
export const SPRING_SPATIAL: Transition = {
  type: "spring",
  stiffness: 140,
  damping: 22,
  mass: 1.1,
};

/** Stagger for narrative beats. 70ms is where a sequence becomes legible as a
 *  sequence; below ~40ms the eye reads it as simultaneous. */
export function spatialStagger(delay = 0): Variants {
  return {
    initial: {},
    animate: { transition: { delayChildren: delay, staggerChildren: 0.07 } },
  };
}

export const spatialItem: Variants = {
  initial: { opacity: 0, y: 26, filter: "blur(6px)" },
  animate: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: SPATIAL.settle, ease: EASE.out },
  },
};

/** Route transition: short, vertical, never a full-viewport slide. */
export const pageVariants: Variants = {
  initial: { opacity: 0, y: 8 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: DUR.base + 0.04, ease: EASE.out },
  },
  exit: { opacity: 0, y: -6, transition: { duration: 0.13, ease: EASE.in } },
};

/** Overlay (dialog, palette, drawer). Exits at 0.6x the entrance. */
export const overlayVariants: Variants = {
  initial: { opacity: 0, y: 12, scale: 0.98 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: DUR.base, ease: EASE.out },
  },
  exit: {
    opacity: 0,
    y: 8,
    scale: 0.985,
    transition: { duration: DUR.fast, ease: EASE.in },
  },
};

export const scrimVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.18, ease: EASE.out } },
  exit: { opacity: 0, transition: { duration: 0.12, ease: EASE.in } },
};

/** Stagger: 24ms between siblings, capped so long lists stay instant. */
export function staggerContainer(count: number, delay = 0): Variants {
  const perItem = 0.024;
  const capped = Math.min(count, 10);
  return {
    initial: {},
    animate: {
      transition: {
        delayChildren: delay,
        staggerChildren: Math.min(perItem, 0.32 / Math.max(capped, 1)),
      },
    },
  };
}

export const staggerItem: Variants = {
  initial: { opacity: 0, y: 6 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: DUR.base, ease: EASE.out },
  },
};

/** Scroll reveal used on the landing page only. */
export const revealVariants: Variants = {
  initial: { opacity: 0, y: 18 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: DUR.slow + 0.1, ease: EASE.out },
  },
};

/** Panel content fade leads the width animation so text never squashes. */
export const railContentVariants: Variants = {
  open: { opacity: 1, transition: { delay: 0.06, duration: DUR.fast } },
  closed: { opacity: 0, transition: { duration: 0.06 } },
};

export const listItemVariants: Variants = {
  initial: { opacity: 0, x: -6 },
  animate: { opacity: 1, x: 0, transition: { duration: DUR.base, ease: EASE.out } },
  exit: { opacity: 0, x: 6, height: 0, transition: { duration: DUR.fast } },
};
