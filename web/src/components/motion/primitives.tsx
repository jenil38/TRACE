"use client";

import * as React from "react";
import {
  MotionConfig,
  animate,
  motion,
  useInView,
  useMotionValue,
} from "framer-motion";
import { DUR, EASE, revealVariants } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/hooks";

/** Wraps the app: Framer honours the OS reduced-motion setting globally. */
export function MotionConfigProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/* -------------------------------------------------------- animated number -- */

/**
 * Interpolates only when the value *changes while visible*. Mount-time
 * count-ups are theatre and are off by default (docs/14 §3).
 */
export function AnimatedNumber({
  value,
  format = (v) => Math.round(v).toString(),
  className,
  animateOnMount = false,
}: {
  value: number;
  format?: (v: number) => string;
  className?: string;
  animateOnMount?: boolean;
}) {
  const reduced = usePrefersReducedMotion();
  const mv = useMotionValue(animateOnMount ? 0 : value);
  const [display, setDisplay] = React.useState(() => format(value));
  const prev = React.useRef(value);

  React.useEffect(() => {
    const unsub = mv.on("change", (v) => setDisplay(format(v)));
    return unsub;
  }, [mv, format]);

  React.useEffect(() => {
    if (reduced) {
      mv.set(value);
      setDisplay(format(value));
      prev.current = value;
      return;
    }
    const delta = Math.abs(value - prev.current);
    if (delta === 0 && !animateOnMount) return;
    // duration scales with the magnitude of the change, 140-520ms
    const duration = Math.min(0.52, 0.14 + Math.min(delta / 100, 1) * 0.38);
    const controls = animate(mv, value, { duration, ease: EASE.precise });
    prev.current = value;
    return controls.stop;
  }, [value, mv, reduced, format, animateOnMount]);

  return (
    <span className={cn("tabular", className)}>
      {display}
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}

/* -------------------------------------------------------- reveal on scroll -- */

export function Reveal({
  children,
  delay = 0,
  className,
  as = "div",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
  as?: "div" | "section" | "li";
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-12% 0px" });
  const MotionTag = motion[as] as typeof motion.div;

  return (
    <MotionTag
      ref={ref}
      className={className}
      variants={revealVariants}
      initial="initial"
      animate={inView ? "animate" : "initial"}
      transition={{ delay }}
    >
      {children}
    </MotionTag>
  );
}

/* ---------------------------------------------------------- stagger list -- */

export function StaggerList({
  children,
  className,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <motion.div
      className={className}
      initial="initial"
      animate="animate"
      variants={{
        animate: { transition: { staggerChildren: 0.024, delayChildren: delay } },
      }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      variants={{
        initial: { opacity: 0, y: 6 },
        animate: {
          opacity: 1,
          y: 0,
          transition: { duration: DUR.base, ease: EASE.out },
        },
      }}
    >
      {children}
    </motion.div>
  );
}

/* ------------------------------------------------------------- transitions -- */

/** Route-level transition. Short, vertical — never a viewport slide. */
export function PageTransition({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DUR.base + 0.04, ease: EASE.out }}
    >
      {children}
    </motion.div>
  );
}
