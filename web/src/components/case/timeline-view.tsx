"use client";

import * as React from "react";
import { Bot, Cog, Plug, User } from "lucide-react";
import type { ActorType, CaseEvent } from "@/types";
import { formatDate, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/data/panel";
import { Tooltip } from "@/components/primitives/tooltip";
import { EmptyState } from "@/components/feedback/states";
import { useCaseData } from "@/components/case/case-data";

const ACTOR = {
  USER: { icon: User, label: "Human", cls: "text-ink" },
  MODEL: { icon: Bot, label: "Model", cls: "text-accent" },
  SYSTEM: { icon: Cog, label: "System", cls: "text-ink-tertiary" },
  INTEGRATION: { icon: Plug, label: "Integration", cls: "text-status-info" },
} as const;

/**
 * The audit ledger. Human and model actions are distinguished by icon, border
 * treatment and label - the single most important affordance in the whole audit
 * surface (docs/12 §4). SYSTEM noise is one toggle away.
 */
export function TimelineView() {
  const { events, streaming } = useCaseData();

  const [visible, setVisible] = React.useState<Set<ActorType>>(
    new Set(["USER", "MODEL", "SYSTEM", "INTEGRATION"]),
  );

  const toggle = (a: ActorType) =>
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(a)) next.delete(a);
      else next.add(a);
      return next;
    });

  const filtered = events.filter((e) => visible.has(e.actorType));

  const byDay = React.useMemo(() => {
    const m = new Map<string, CaseEvent[]>();
    for (const e of filtered) {
      const day = e.occurredAt.slice(0, 10);
      const list = m.get(day) ?? [];
      list.push(e);
      m.set(day, list);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

  const counts = React.useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of events) c[e.actorType] = (c[e.actorType] ?? 0) + 1;
    return c;
  }, [events]);

  return (
    <div className="space-y-3 p-3">
      <Panel
        eyebrow="Audit"
        title={`Investigation timeline · ${events.length} events`}
        description={
          "Append-only. Every state change carries an actor, and no row is ever rewritten." +
          (streaming ? " Live updates are connected." : "")
        }
        actions={
          <div className="flex flex-wrap items-center gap-1">
            {(Object.keys(ACTOR) as ActorType[]).map((a) => {
              const on = visible.has(a);
              const A = ACTOR[a];
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggle(a)}
                  aria-pressed={on}
                  className={cn(
                    "inline-flex h-5 items-center gap-1 rounded-xs border px-1.5 text-2xs transition-colors duration-fast",
                    on
                      ? "border-line-strong bg-surface-3 text-ink"
                      : "border-line-subtle text-ink-disabled",
                  )}
                >
                  <A.icon className="size-2.5" />
                  {A.label}
                  <span className="font-mono opacity-60">{counts[a] ?? 0}</span>
                </button>
              );
            })}
          </div>
        }
        flush
      >
        {events.length === 0 ? (
          <EmptyState
            icon={Bot}
            title="No activity yet"
            description="Every action on this case will appear here with its actor."
          />
        ) : (
        <ol className="relative">
          {byDay.map(([day, dayEvents]) => (
            <li key={day}>
              <h3 className="sticky top-0 z-10 border-y border-line-subtle bg-surface-1/95 px-3.5 py-1.5 backdrop-blur-sm">
                <span className="label-micro">{formatDate(day)}</span>
                <span className="ml-2 font-mono text-2xs text-ink-tertiary">
                  {dayEvents.length} events
                </span>
              </h3>
              <ol className="divide-y divide-line-subtle">
                {dayEvents.map((e) => {
                  const A = ACTOR[e.actorType];
                  return (
                    <li
                      key={e.id}
                      className={cn(
                        "flex items-start gap-3 px-3.5 py-2.5 transition-colors duration-fast hover:bg-surface-2/60",
                        e.actorType === "USER" && "border-l-2 border-l-accent/60",
                        e.actorType === "MODEL" &&
                          "border-l-2 border-dashed border-l-line-strong",
                      )}
                    >
                      <span className="w-11 shrink-0 pt-0.5 font-mono text-2xs tabular text-ink-tertiary">
                        {formatTime(e.occurredAt)}
                      </span>

                      <Tooltip content={`${A.label} action · ${e.actorLabel}`}>
                        <span className={cn("mt-0.5 shrink-0", A.cls)}>
                          <A.icon className="size-3.5" />
                        </span>
                      </Tooltip>

                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-xs text-ink">{e.summary}</span>
                          <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-ink-tertiary">
                            {e.type}
                          </span>
                        </span>
                        {e.detail && (
                          <span className="mt-0.5 block text-2xs leading-relaxed text-ink-tertiary">
                            {e.detail}
                          </span>
                        )}
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono text-2xs text-ink-tertiary">
                            {e.actorLabel}
                          </span>
                          {e.meta &&
                            Object.entries(e.meta).map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded-xs bg-surface-3 px-1 font-mono text-[9px] text-ink-tertiary"
                              >
                                {k}={String(v)}
                              </span>
                            ))}
                        </span>
                      </span>

                      <span className="shrink-0 pt-0.5 font-mono text-2xs text-ink-tertiary">
                        #{e.seq}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </li>
          ))}
        </ol>
        )}

        <p className="border-t border-line-subtle px-3.5 py-2.5 font-mono text-2xs text-ink-tertiary">
          {events.length} event(s) · sequence contiguous 1-{events.length} ·
          UPDATE and DELETE are revoked on this table at the database level
        </p>
      </Panel>
    </div>
  );
}
