"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Cog, Plug, User } from "lucide-react";
import { api } from "@/lib/api";
import { formatPercent, relativeTime, slaHeadroom } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Panel, SectionHeading } from "@/components/data/panel";
import { SpatialStage } from "@/components/spatial/spatial-panel";
import { StatTile } from "@/components/data/stat-tile";
import { PageTransition } from "@/components/motion/primitives";
import { StatusDot } from "@/components/state/indicators";
import { CaseTable } from "@/components/cases/case-table";
import { ConstellationPanel } from "@/components/dashboard/constellation-panel";
import { ErrorState, SkeletonTiles } from "@/components/feedback/states";
import { useResource } from "@/hooks/use-resource";
import { useAuth } from "@/lib/auth";

export default function CommandCenterPage() {
  const { can, user } = useAuth();
  const cases = useResource(() => api.listCases(), []);
  const review = useResource(
    () => (can("review:read") ? api.reviewQueue() : Promise.resolve([])),
    [],
  );
  const health = useResource(
    () => (can("ops:read") ? api.health() : Promise.resolve(null)),
    [],
  );
  const audit = useResource(
    () => (can("audit:read") ? api.auditLog() : Promise.resolve([])),
    [],
  );

  // Memoised because `?? []` mints a new array every render, which would
  // make the metrics memo below recompute on every render regardless.
  const rows = React.useMemo(() => cases.data ?? [], [cases.data]);
  const metrics = React.useMemo(() => {
    const active = rows.filter(
      (c) => !["DECIDED", "CLOSED", "WITHDRAWN"].includes(c.state),
    );
    const scored = rows.filter((c) => c.confidence !== null);
    return {
      active: active.length,
      highRisk: rows.filter((c) => (c.riskScore ?? 0) >= 70).length,
      pendingReview: (review.data ?? []).filter((r) => r.status === "PENDING").length,
      processing: rows.reduce((s, c) => s + (c.counts.documentsProcessing ?? 0), 0),
      failed: rows.reduce((s, c) => s + (c.counts.documentsFailed ?? 0), 0),
      meanConfidence: scored.length
        ? scored.reduce((s, c) => s + (c.confidence ?? 0), 0) / scored.length
        : 0,
      slaAtRisk: rows.filter(
        (c) =>
          c.slaDueAt &&
          slaHeadroom(c.slaDueAt, new Date()).atRisk &&
          !["DECIDED", "CLOSED"].includes(c.state),
      ).length,
    };
  }, [rows, review.data]);

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[110rem] space-y-5 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Operations"
          title="Command Center"
          description={`Signed in as ${user?.name} · ${user?.role.replace("_", " ").toLowerCase()}. Everything below is computed from real evidence.`}
          actions={
            <Button asChild variant="secondary" size="sm">
              <Link href="/cases">
                All cases
                <ArrowRight />
              </Link>
            </Button>
          }
        />

        {cases.error ? (
          <ErrorState
            title="Could not load the portfolio"
            description={cases.error.message}
            onRetry={cases.reload}
          />
        ) : cases.initial ? (
          <SkeletonTiles count={6} />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <StatTile label="Active investigations" value={metrics.active} href="/cases" />
              <StatTile
                label="High risk"
                value={metrics.highRisk}
                tone="critical"
                href="/cases"
                hint="Composite risk at or above 70"
              />
              <StatTile
                label="Awaiting review"
                value={metrics.pendingReview}
                tone="elevated"
                href="/review"
                hint="Escalated by rules R1-R7"
              />
              <StatTile
                label="Processing"
                value={metrics.processing}
                unit="docs"
                tone="accent"
                hint="Documents currently moving through the pipeline"
              />
              <StatTile
                label="Mean AI confidence"
                value={metrics.meanConfidence}
                format="decimal2"
                tone="stable"
                hint="Across all findings on scored cases"
              />
              <StatTile
                label="Ingestion failures"
                value={metrics.failed}
                tone="elevated"
                href="/health"
                hint="Documents that failed and were not superseded"
              />
            </div>

            <ConstellationPanel cases={rows} />

            {/* Depth carries the hierarchy the layout already implies: the
                workload table is what the analyst is here for, the side column
                is context. Reading that from a plane costs nothing and works
                before anyone parses a heading. */}
            <SpatialStage className="grid gap-4 xl:grid-cols-3">
              <div className="space-y-4 xl:col-span-2">
                <CaseTable
                  cases={rows}
                  title="Active investigations"
                  eyebrow="Workload"
                  limit={10}
                />
              </div>
              <div className="space-y-4">
                {can("review:read") && <ReviewPanel items={review.data ?? []} />}
                {can("ops:read") && health.data && <HealthPanel health={health.data} />}
                {can("audit:read") && <AuditPanel entries={audit.data ?? []} />}
              </div>
            </SpatialStage>

            {metrics.slaAtRisk > 0 && (
              <p className="pb-2 font-mono text-2xs text-ink-tertiary">
                {metrics.slaAtRisk} case{metrics.slaAtRisk === 1 ? "" : "s"} within 48
                hours of the SLA deadline.
              </p>
            )}
          </>
        )}
      </div>
    </PageTransition>
  );
}

function ReviewPanel({ items }: { items: Awaited<ReturnType<typeof api.reviewQueue>> }) {
  return (
    <Panel
      eyebrow="Supervision"
      title={`Review queue · ${items.length}`}
      actions={
        <Button asChild size="xs" variant="ghost">
          <Link href="/review">
            Open
            <ArrowRight />
          </Link>
        </Button>
      }
      flush
    >
      {items.length === 0 ? (
        <p className="px-3.5 py-6 text-center text-xs text-ink-tertiary">Queue clear.</p>
      ) : (
        <ul className="divide-y divide-line-subtle">
          {items.slice(0, 5).map((r) => (
            <li key={r.id}>
              <Link
                href={`/cases/${r.caseId}`}
                className="block px-3.5 py-2.5 transition-colors hover:bg-surface-3"
              >
                <p className="truncate text-xs text-ink">{r.caseTitle}</p>
                <p className="mt-0.5 truncate font-mono text-2xs text-ink-tertiary">
                  {r.caseNumber} · {r.reasonCodes.length} rule
                  {r.reasonCodes.length === 1 ? "" : "s"}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function HealthPanel({ health }: { health: NonNullable<Awaited<ReturnType<typeof api.health>>> }) {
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
                s.status === "OPERATIONAL" ? "ok" : s.status === "DEGRADED" ? "warn" : "critical"
              }
              pulse={s.status !== "OPERATIONAL"}
              label={s.status}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs text-ink">{s.name}</span>
              <span className="block truncate text-2xs text-ink-tertiary">{s.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-subtle px-3.5 py-2 font-mono text-2xs text-ink-tertiary">
        <span>queue {health.queueDepth}</span>
        <span>chunks {health.chunkCount}</span>
        <span>fail {formatPercent(health.extractionFailureRate, 1)}</span>
      </div>
    </Panel>
  );
}

const ACTOR_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  "AUTH.LOGIN": User,
  "AUTH.REGISTER": User,
  "AUTH.LOGOUT": User,
  "AUTH.LOGIN_FAILED": Cog,
  "SECURITY.TOKEN_REUSE": Cog,
};

function AuditPanel({ entries }: { entries: Awaited<ReturnType<typeof api.auditLog>> }) {
  return (
    <Panel eyebrow="Security" title="Access log" flush>
      {entries.length === 0 ? (
        <p className="px-3.5 py-6 text-center text-xs text-ink-tertiary">No entries.</p>
      ) : (
        <ul className="divide-y divide-line-subtle">
          {entries.slice(0, 8).map((a) => {
            const Icon = ACTOR_ICON[a.action] ?? Plug;
            return (
              <li key={a.id} className="flex items-start gap-2.5 px-3.5 py-2">
                <Icon
                  className={cn(
                    "mt-0.5 size-3.5 shrink-0",
                    a.outcome === "SUCCESS" ? "text-ink-tertiary" : "text-status-critical",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-2xs text-ink">
                    {a.action}
                  </span>
                  <span className="block truncate text-2xs text-ink-tertiary">
                    {a.actorLabel}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-2xs text-ink-tertiary">
                  {relativeTime(a.createdAt, new Date())}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
