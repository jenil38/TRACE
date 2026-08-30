"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Bot, Cog, Plug, User } from "lucide-react";
import type {
  CaseEvent,
  DocumentRecord,
  SystemAlert,
  SystemHealth,
} from "@/types";
import { formatPercent, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/data/panel";
import { ConfidenceAreaChart } from "@/components/data/lazy-charts";
import { Button } from "@/components/primitives/button";
import { StatusDot } from "@/components/state/indicators";
import { PipelineStages } from "@/components/state/pipeline";
import { EmptyState } from "@/components/feedback/states";

/* ------------------------------------------------------------- activity -- */

const ACTOR_ICON = {
  USER: User,
  SYSTEM: Cog,
  MODEL: Bot,
  INTEGRATION: Plug,
} as const;

/**
 * The distinction between "a person decided" and "a model proposed" is the most
 * important affordance in the audit surface, so it is carried by icon, border
 * treatment and label — never by colour alone.
 */
export function ActivityFeed({ events }: { events: CaseEvent[] }) {
  return (
    <Panel eyebrow="Cross-case" title="Recent activity" flush>
      <ul className="divide-y divide-line-subtle">
        {events.map((e) => {
          const Icon = ACTOR_ICON[e.actorType];
          return (
            <li key={e.id}>
              <Link
                href={`/cases/${e.caseId}/timeline`}
                className={cn(
                  "flex items-start gap-2.5 px-3.5 py-2.5 transition-colors duration-fast hover:bg-surface-3",
                  e.actorType === "MODEL" && "border-l-2 border-l-line border-dashed",
                  e.actorType === "USER" && "border-l-2 border-l-accent/60",
                )}
              >
                <Icon className="mt-0.5 size-3.5 shrink-0 text-ink-tertiary" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-ink">{e.summary}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 font-mono text-2xs text-ink-tertiary">
                    <span>{e.caseNumber}</span>
                    <span aria-hidden>·</span>
                    <span>{e.actorLabel}</span>
                  </span>
                </span>
                <span className="shrink-0 font-mono text-2xs text-ink-tertiary">
                  {relativeTime(e.occurredAt)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/* ------------------------------------------------------------ processing -- */

export function ProcessingPanel({ documents }: { documents: DocumentRecord[] }) {
  return (
    <Panel
      eyebrow="Live"
      title="Processing"
      description={`${documents.length} document${documents.length === 1 ? "" : "s"} in the ingestion pipeline`}
      flush
    >
      {documents.length === 0 ? (
        <EmptyState
          icon={Cog}
          compact
          title="Pipeline idle"
          description="No documents are currently being ingested."
          coverage="Mean ingest time today: 18.4 s"
        />
      ) : (
        <ul className="divide-y divide-line-subtle">
          {documents.map((d) => (
            <li key={d.id} className="space-y-2 px-3.5 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-xs text-ink">{d.filename}</span>
                <span className="shrink-0 font-mono text-2xs text-ink-tertiary">
                  {d.pageCount} pp
                </span>
              </div>
              <PipelineStages document={d} live showLabels size="xs" />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ---------------------------------------------------------------- alerts -- */

export function AlertsPanel({ alerts }: { alerts: SystemAlert[] }) {
  return (
    <Panel eyebrow="Attention" title="Alerts" flush>
      <ul className="divide-y divide-line-subtle">
        {alerts.map((a) => (
          <li key={a.id}>
            <Link
              href={a.href ?? "#"}
              className="flex items-start gap-2.5 px-3.5 py-2.5 transition-colors duration-fast hover:bg-surface-3"
            >
              <AlertTriangle
                className={cn(
                  "mt-0.5 size-3.5 shrink-0",
                  a.severity === "HIGH"
                    ? "text-status-critical"
                    : a.severity === "MEDIUM"
                      ? "text-status-elevated"
                      : "text-status-guarded",
                )}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-ink">{a.title}</span>
                <span className="mt-0.5 block text-2xs leading-relaxed text-ink-secondary">
                  {a.detail}
                </span>
              </span>
              <ArrowRight className="mt-0.5 size-3 shrink-0 text-ink-disabled" />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/* ------------------------------------------------------------ health mini -- */

export function HealthPanel({ health }: { health: SystemHealth }) {
  return (
    <Panel
      eyebrow="Platform"
      title="System health"
      actions={
        <Button asChild size="xs" variant="ghost">
          <Link href="/health">
            Detail
            <ArrowRight />
          </Link>
        </Button>
      }
      flush
    >
      <ul className="divide-y divide-line-subtle">
        {health.services.map((s) => (
          <li key={s.id} className="flex items-center gap-2.5 px-3.5 py-2">
            <StatusDot
              tone={
                s.status === "OPERATIONAL"
                  ? "ok"
                  : s.status === "DEGRADED"
                    ? "warn"
                    : "critical"
              }
              pulse={s.status !== "OPERATIONAL"}
              label={s.status}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs text-ink">{s.name}</span>
              <span className="block truncate text-2xs text-ink-tertiary">
                {s.detail}
              </span>
            </span>
            {s.latencyMs > 0 && (
              <span className="shrink-0 font-mono text-2xs tabular text-ink-tertiary">
                {s.latencyMs < 1000 ? `${s.latencyMs}ms` : `${(s.latencyMs / 1000).toFixed(1)}s`}
              </span>
            )}
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-2 border-t border-line-subtle px-3.5 py-2">
        <span className="text-2xs text-ink-tertiary">Queue depth</span>
        <span className="font-mono text-2xs tabular text-ink">{health.queueDepth}</span>
        <span className="text-2xs text-ink-tertiary">Workers</span>
        <span className="font-mono text-2xs tabular text-ink">
          {health.workers.active}/{health.workers.total}
        </span>
      </div>
    </Panel>
  );
}

/* -------------------------------------------------------- confidence chart */

export function ConfidenceTrend({
  data,
}: {
  data: { day: string; confidence: number; volume: number }[];
}) {
  return (
    <Panel
      eyebrow="Quality"
      title="Mean extraction confidence"
      description="Rolling 7 days, across all active cases"
    >
      <div className="h-40 w-full">
        <ConfidenceAreaChart data={data} />
      </div>

      {/* Accessible equivalent for the chart. */}
      <table className="sr-only">
        <caption>Mean extraction confidence by day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Confidence</th>
            <th scope="col">Volume</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}>
              <th scope="row">{d.day}</th>
              <td>{formatPercent(d.confidence, 1)}</td>
              <td>{d.volume}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
