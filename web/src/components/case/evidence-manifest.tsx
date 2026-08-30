"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { Check, Minus } from "lucide-react";
import type { GapDto } from "@/lib/api";
import { cn } from "@/lib/utils";
import { EASE, SPATIAL } from "@/lib/motion";
import { Tooltip } from "@/components/primitives/tooltip";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * The evidence manifest — what this case type requires, and what has arrived.
 *
 * Showing only the *missing* items, as a warning box, was the wrong shape. A
 * gap is only legible as a gap next to the things that are present: three ticks
 * and one hollow row says "one short" at a glance, where a lone amber box says
 * "something is wrong" and makes the reader go and count.
 *
 * The hollow node is the whole idea. A satisfied requirement is a solid node in
 * the evidence network; a missing one is drawn as the outline of a node that
 * should exist — the same object, unfilled.
 */
export function EvidenceManifest({
  gaps,
  className,
}: {
  gaps: GapDto[];
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();

  // Missing first: the open items are the actionable ones, and burying them
  // under satisfied rows would defeat the point of showing both.
  const ordered = React.useMemo(() => {
    const rank = { OPEN: 0, WAIVED: 1, SATISFIED: 2 } as const;
    return [...gaps].sort(
      (a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3),
    );
  }, [gaps]);

  if (ordered.length === 0) return null;

  const open = ordered.filter((g) => g.status === "OPEN").length;

  return (
    <section className={cn("space-y-2", className)} aria-label="Evidence manifest">
      <header className="flex items-baseline justify-between gap-2">
        <h3 className="label-micro">Required evidence</h3>
        <span
          className={cn(
            "font-mono text-2xs tabular",
            open > 0 ? "text-signal-warm" : "text-status-stable",
          )}
        >
          {ordered.length - open}/{ordered.length}
        </span>
      </header>

      <ul className="space-y-1">
        {ordered.map((gap, i) => {
          const satisfied = gap.status === "SATISFIED";
          const waived = gap.status === "WAIVED";
          const missing = gap.status === "OPEN";

          return (
            <motion.li
              key={gap.id}
              initial={reduced ? false : { opacity: 0, x: -4 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{
                duration: SPATIAL.approach,
                ease: EASE.out,
                delay: Math.min(i, 6) * 0.035,
              }}
              className={cn(
                "flex items-center gap-2.5 rounded-sm border px-2.5 py-1.5 transition-colors",
                missing
                  ? // The outline of a node that should be here and is not.
                    "border-dashed border-signal-warm/45 bg-signal-warm/[0.05]"
                  : "border-line-subtle bg-surface-2",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-full border",
                  satisfied && "border-status-stable bg-status-stable/15 text-status-stable",
                  waived && "border-line-strong bg-surface-3 text-ink-tertiary",
                  missing && "border-dashed border-signal-warm/70 bg-transparent",
                )}
              >
                {satisfied && <Check className="size-2.5" />}
                {waived && <Minus className="size-2.5" />}
              </span>

              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "block truncate text-xs",
                    missing ? "text-ink" : "text-ink-secondary",
                  )}
                >
                  {gap.label}
                </span>
                {missing && gap.rationale && (
                  <span className="mt-0.5 block text-2xs leading-relaxed text-ink-tertiary">
                    {gap.rationale}
                  </span>
                )}
              </span>

              <Tooltip
                content={
                  satisfied
                    ? "A document of this type has been indexed for the case."
                    : waived
                      ? "Waived by a reviewer — recorded in the ledger."
                      : "Required by this case type's evidence manifest; nothing matching has been indexed."
                }
              >
                <span
                  className={cn(
                    "shrink-0 font-mono text-2xs uppercase tracking-[0.08em]",
                    missing ? "text-signal-warm" : "text-ink-tertiary",
                  )}
                >
                  {missing ? "missing" : waived ? "waived" : "held"}
                </span>
              </Tooltip>
            </motion.li>
          );
        })}
      </ul>
    </section>
  );
}
