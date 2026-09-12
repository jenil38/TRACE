"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { EASE, SPATIAL } from "@/lib/motion";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * The trace: a sequence of recorded facts on a single spine.
 *
 * This is the shape the product is named after. An audit list answers "what
 * happened"; a spine answers "in what order, and how far apart" - which is the
 * question a reviewer actually asks when reconstructing a case. Time sits in
 * its own column so the eye can scan intervals without reading any prose, and
 * the spine is continuous so a gap in activity is visible as a gap.
 *
 * Deliberately not a generic list-with-icons: the vertical rule is the
 * information, not decoration. It is what makes "nothing happened for six
 * hours" legible.
 */

export interface TraceEntry {
  id: string;
  /** ISO timestamp. */
  at: string;
  /** Short, scannable - the action. */
  title: React.ReactNode;
  /** Who or what caused it. */
  actor?: React.ReactNode;
  /** One line of detail. */
  detail?: React.ReactNode;
  /** Anything the row wants to append - badges, disclosure, links. */
  children?: React.ReactNode;
  /** Drives the node's colour. Semantic, not decorative. */
  tone?: "neutral" | "accent" | "warm" | "critical" | "stable";
  /** Renders the node hollow - used for a pending or expected-but-absent step. */
  pending?: boolean;
}

const NODE_TONE: Record<NonNullable<TraceEntry["tone"]>, string> = {
  neutral: "border-line-strong bg-surface-3",
  accent: "border-accent bg-accent",
  warm: "border-signal-warm bg-signal-warm",
  critical: "border-status-critical bg-status-critical",
  stable: "border-status-stable bg-status-stable",
};

export function TraceTimeline({
  entries,
  className,
  dense,
}: {
  entries: TraceEntry[];
  className?: string;
  /** Tighter rhythm for rails and side panels. */
  dense?: boolean;
}) {
  const reduced = usePrefersReducedMotion();

  // Day boundaries are computed once per render rather than per row: an audit
  // trail can be long, and formatting a date inside the map would do it twice
  // for every entry.
  const rows = React.useMemo(() => {
    let lastDay = "";
    return entries.map((entry) => {
      const date = new Date(entry.at);
      const day = Number.isNaN(date.getTime())
        ? ""
        : date.toLocaleDateString(undefined, {
            day: "numeric",
            month: "short",
            year: "numeric",
          });
      const newDay = day !== lastDay;
      lastDay = day;
      return {
        entry,
        day,
        newDay,
        time: Number.isNaN(date.getTime())
          ? "--:--"
          : date.toLocaleTimeString(undefined, {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            }),
      };
    });
  }, [entries]);

  return (
    <ol className={cn("relative", className)}>
      {/* The spine. Sits behind the nodes and stops short of the last one so
          the trace reads as terminating rather than running off the panel. */}
      <span
        aria-hidden
        className="absolute bottom-4 left-[4.25rem] top-2 w-px bg-line-subtle"
      />

      {rows.map(({ entry, day, newDay, time }, i) => (
        <React.Fragment key={entry.id}>
          {newDay && (
            <li className="relative flex items-center gap-3 py-2 pl-2">
              <span className="w-14 shrink-0" />
              <span className="relative z-10 rounded-xs border border-line-subtle bg-base px-1.5 py-0.5 font-mono text-2xs uppercase tracking-[0.1em] text-ink-tertiary">
                {day}
              </span>
              <span className="h-px flex-1 bg-line-subtle" aria-hidden />
            </li>
          )}

          <motion.li
            initial={reduced ? false : { opacity: 0, x: -6 }}
            whileInView={reduced ? undefined : { opacity: 1, x: 0 }}
            viewport={{ once: true, margin: "-40px" }}
            transition={{
              duration: SPATIAL.approach,
              ease: EASE.out,
              // Cap the stagger: on a 200-entry trail an uncapped index delay
              // would leave the last rows waiting seconds to appear.
              delay: Math.min(i, 8) * 0.03,
            }}
            className={cn(
              "relative flex gap-3 pl-2",
              dense ? "py-1.5" : "py-2.5",
            )}
          >
            <time
              dateTime={entry.at}
              className="w-14 shrink-0 pt-0.5 text-right font-mono text-2xs tabular text-ink-tertiary"
            >
              {time}
            </time>

            <span
              aria-hidden
              className={cn(
                "relative z-10 mt-1 size-2 shrink-0 rounded-full border",
                entry.pending
                  ? "border-dashed border-line-strong bg-base"
                  : NODE_TONE[entry.tone ?? "neutral"],
              )}
            />

            <div className="min-w-0 flex-1 pb-0.5">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-xs font-medium text-ink">{entry.title}</span>
                {entry.actor && (
                  <span className="font-mono text-2xs text-ink-tertiary">
                    {entry.actor}
                  </span>
                )}
              </div>
              {entry.detail && (
                <p className="mt-0.5 text-2xs leading-relaxed text-ink-secondary">
                  {entry.detail}
                </p>
              )}
              {entry.children}
            </div>
          </motion.li>
        </React.Fragment>
      ))}
    </ol>
  );
}
