"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { EASE, SPATIAL } from "@/lib/motion";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * Stages a composite result so it arrives in the order it was produced.
 *
 * The copilot answer is not one object. It is a retrieval, then a set of
 * evidence, then a claim grounded in that evidence. Rendering all three at once
 * asks the reader to trust the claim and check the sources afterwards — which
 * is exactly the habit this product exists to break. Showing the evidence
 * first, and the answer after it, makes the order of trust match the order of
 * derivation.
 *
 * This is presentation only: the response has already fully arrived, so nothing
 * here delays access to information. Under reduced motion every stage renders
 * immediately, because a user who asked for less movement should not be made to
 * wait for a sequence they cannot see.
 */

export interface StageProps {
  /** Stage index. 0 renders first. */
  step: number;
  children: React.ReactNode;
  className?: string;
}

const StageContext = React.createContext<{ current: number; reduced: boolean }>({
  current: Number.POSITIVE_INFINITY,
  reduced: true,
});

export function ProgressiveReveal({
  children,
  stages,
  interval = 260,
  className,
}: {
  children: React.ReactNode;
  /** How many stages to advance through. */
  stages: number;
  /** Milliseconds between stages. */
  interval?: number;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [current, setCurrent] = React.useState(reduced ? stages : 0);

  React.useEffect(() => {
    if (reduced) {
      setCurrent(stages);
      return;
    }
    if (current >= stages) return;
    const id = setTimeout(() => setCurrent((c) => c + 1), interval);
    return () => clearTimeout(id);
  }, [current, stages, interval, reduced]);

  return (
    <StageContext.Provider value={{ current, reduced }}>
      <div className={className}>{children}</div>
    </StageContext.Provider>
  );
}

/** One stage. Renders nothing until its turn, then reveals. */
export function Stage({ step, children, className }: StageProps) {
  const { current, reduced } = React.useContext(StageContext);
  const visible = current >= step;

  if (reduced) return <div className={className}>{children}</div>;
  if (!visible) return null;

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: SPATIAL.approach, ease: EASE.out }}
    >
      {children}
    </motion.div>
  );
}

/**
 * The retrieval indicator shown while an answer is being produced.
 *
 * Named stages rather than a spinner: "hybrid retrieval" failing and "citation
 * binding" failing are different problems, and a spinner cannot tell you which
 * one you are waiting on.
 */
export function RetrievalStages({
  active,
  className,
}: {
  active: boolean;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const STEPS = ["retrieving", "reranking", "binding citations"] as const;
  const [i, setI] = React.useState(0);

  React.useEffect(() => {
    if (!active || reduced) return;
    const id = setInterval(() => setI((v) => (v + 1) % STEPS.length), 700);
    return () => clearInterval(id);
  }, [active, reduced, STEPS.length]);

  if (!active) return null;

  return (
    <p
      className={cn("flex items-center gap-2 font-mono text-2xs text-accent", className)}
      aria-live="polite"
    >
      <span className="inline-block size-1 animate-pulse rounded-full bg-accent" />
      {STEPS.map((s, idx) => (
        <span
          key={s}
          className={cn(
            "transition-opacity duration-base",
            reduced || idx <= i ? "opacity-100" : "opacity-30",
          )}
        >
          {s}
          {idx < STEPS.length - 1 && <span className="mx-1 text-ink-tertiary">→</span>}
        </span>
      ))}
    </p>
  );
}
