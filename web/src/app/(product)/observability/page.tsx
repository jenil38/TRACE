"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertOctagon,
  Database,
  Gauge,
  HardDrive,
  Layers,
  Lock,
  ScanLine,
  Timer,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatBytes, formatNumber, formatPercent, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/primitives/badge";
import { Button } from "@/components/primitives/button";
import { Segmented } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { Panel, SectionHeading } from "@/components/data/panel";
import { PageTransition } from "@/components/motion/primitives";
import { EmptyState, ErrorState, SkeletonTiles } from "@/components/feedback/states";
import { MetricGrid } from "@/components/lab/metric-tile";
import { useResource } from "@/hooks/use-resource";

const WINDOWS = [
  { value: "1", label: "1h" },
  { value: "24", label: "24h" },
  { value: "168", label: "7d" },
];

export default function ObservabilityPage() {
  const { can } = useAuth();
  const allowed = can("ops:read");
  const [hours, setHours] = React.useState("24");

  const obs = useResource(
    () => api.observability(Number(hours)),
    [hours],
    { enabled: allowed, pollMs: 15_000 },
  );

  if (!allowed) {
    return (
      <PageTransition className="h-full overflow-y-auto">
        <div className="mx-auto max-w-3xl p-6">
          <Panel flush>
            <EmptyState
              icon={Lock}
              title="Observability not available"
              description="Request telemetry requires ops:read."
              action={
                <Button asChild size="sm" variant="secondary">
                  <Link href="/command-center">Back to command center</Link>
                </Button>
              }
            />
          </Panel>
        </div>
      </PageTransition>
    );
  }

  const d = obs.data;

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[100rem] space-y-4 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Operations"
          title="Observability"
          description="Latency and error rates come from middleware that writes on its own session, so a handler that rolled back cannot erase the record of its own failure."
          actions={
            <div className="flex items-center gap-2">
              <Segmented
                label="Telemetry window"
                value={hours}
                onChange={setHours}
                options={WINDOWS}
              />
              <Button asChild size="sm" variant="secondary">
                <Link href="/health">
                  <Activity />
                  Service status
                </Link>
              </Button>
            </div>
          }
        />

        {obs.error ? (
          <ErrorState
            title="Could not load telemetry"
            description={obs.error.message}
            onRetry={obs.reload}
          />
        ) : !d ? (
          <SkeletonTiles count={4} />
        ) : (
          <>
            <MetricGrid metrics={d.system} />

            <div className="grid gap-4 xl:grid-cols-3">
              <div className="space-y-4 xl:col-span-2">
                <Panel
                  eyebrow="Per route"
                  title="Request latency"
                  description="Identifiers are collapsed before grouping, so a percentile is never computed over a population of one."
                  flush
                >
                  {d.routes.length === 0 ? (
                    <EmptyState
                      compact
                      icon={Timer}
                      title="No requests in this window"
                      description="Telemetry is written per request. Use the app and it appears here."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[34rem] border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-line">
                            <th scope="col" className="label-micro px-3.5 py-2 text-left font-normal">
                              Route
                            </th>
                            <th scope="col" className="label-micro px-2 py-2 text-right font-normal">
                              Calls
                            </th>
                            <th scope="col" className="label-micro px-2 py-2 text-right font-normal">
                              Avg
                            </th>
                            <th scope="col" className="label-micro px-2 py-2 text-right font-normal">
                              Max
                            </th>
                            <th scope="col" className="label-micro px-3.5 py-2 text-right font-normal">
                              5xx
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.routes.map((r) => (
                            <tr key={r.route} className="border-b border-line-subtle last:border-b-0">
                              <td className="truncate px-3.5 py-1.5 font-mono text-xs text-ink">
                                {r.route}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono text-xs tabular text-ink-secondary">
                                {formatNumber(r.count)}
                              </td>
                              <td
                                className={cn(
                                  "px-2 py-1.5 text-right font-mono text-xs tabular",
                                  r.avgMs > 1000 ? "text-status-elevated" : "text-ink",
                                )}
                              >
                                {r.avgMs.toFixed(0)} ms
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono text-xs tabular text-ink-tertiary">
                                {r.maxMs.toFixed(0)} ms
                              </td>
                              <td
                                className={cn(
                                  "px-3.5 py-1.5 text-right font-mono text-xs tabular",
                                  r.errors > 0 ? "text-status-critical" : "text-ink-tertiary",
                                )}
                              >
                                {r.errors}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Panel>

                <Panel
                  eyebrow="Background work"
                  title="Queue"
                  description="Liveness is inferred from the last job claim - there is no heartbeat table, and an invented UP badge would be a lie."
                >
                  <div className="grid grid-cols-3 gap-2.5">
                    <QueueStat label="Queued" value={d.queue.queued} tone="neutral" />
                    <QueueStat label="Running" value={d.queue.running} tone="accent" />
                    <QueueStat label="Failed" value={d.queue.failed} tone="critical" />
                  </div>
                  <p className="mt-2.5 font-mono text-2xs text-ink-tertiary">
                    worker last claimed{" "}
                    {d.worker.lastClaimAt
                      ? relativeTime(d.worker.lastClaimAt, new Date())
                      : "never in this deployment"}
                  </p>

                  {d.queue.recentFailures.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      <p className="label-micro flex items-center gap-1.5">
                        <AlertOctagon className="size-3 text-status-critical" />
                        Recent failures
                      </p>
                      <ul className="space-y-1">
                        {d.queue.recentFailures.map((f) => (
                          <li
                            key={f.id}
                            className="rounded-sm border border-status-critical/25 bg-status-critical/[0.05] px-2.5 py-1.5"
                          >
                            <p className="flex items-center justify-between gap-2 font-mono text-2xs text-ink-secondary">
                              <span className="truncate">{f.task}</span>
                              <span className="shrink-0 text-ink-tertiary">
                                attempt {f.attempts}
                              </span>
                            </p>
                            <p className="mt-0.5 line-clamp-2 font-mono text-2xs text-status-critical">
                              {f.error}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Panel>
              </div>

              <div className="space-y-4">
                <Panel eyebrow="Index" title="Embedding coverage">
                  <div className="space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-2xl font-medium tracking-[-0.02em] text-ink">
                        {d.embeddings.coverage === null
                          ? "-"
                          : formatPercent(d.embeddings.coverage, 1)}
                      </span>
                      <span className="font-mono text-2xs text-ink-tertiary">
                        {formatNumber(d.embeddings.chunksEmbedded)} /{" "}
                        {formatNumber(d.embeddings.chunksTotal)} chunks
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-surface-3">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${(d.embeddings.coverage ?? 0) * 100}%` }}
                      />
                    </div>
                    <dl className="space-y-1.5 pt-1">
                      <Row icon={Layers} label="Model" value={d.embeddings.model} />
                      <Row
                        icon={Gauge}
                        label="Dimensions"
                        value={String(d.embeddings.dimensions)}
                      />
                    </dl>
                    {d.embeddings.coverage !== null && d.embeddings.coverage < 1 && (
                      <p className="text-2xs leading-relaxed text-status-elevated">
                        Unembedded chunks are invisible to semantic search. They still
                        match lexically, which is why hybrid retrieval degrades rather
                        than fails.
                      </p>
                    )}
                  </div>
                </Panel>

                <Panel eyebrow="Runtime" title="Data plane">
                  <dl className="space-y-1.5">
                    <Row
                      icon={Database}
                      label="Dialect"
                      value={d.database.dialect}
                      badge={d.database.reachable ? "reachable" : "unreachable"}
                      tone={d.database.reachable ? "stable" : "critical"}
                    />
                    <Row icon={Layers} label="Vector index" value={d.database.vectorIndex} />
                    <Row
                      icon={ScanLine}
                      label="OCR engine"
                      value={d.ocr.engine ?? "none resolved"}
                      badge={d.ocr.available ? "available" : "unavailable"}
                      tone={d.ocr.available ? "stable" : "elevated"}
                    />
                    <Row
                      icon={HardDrive}
                      label="Documents on disk"
                      value={
                        d.storage.available
                          ? `${formatBytes(d.storage.documentBytes)} · ${d.storage.fileCount} files`
                          : "could not read the storage directory"
                      }
                    />
                    {d.storage.databaseBytes !== null && (
                      <Row
                        icon={Database}
                        label="Database file"
                        value={formatBytes(d.storage.databaseBytes)}
                      />
                    )}
                  </dl>
                  <p className="mt-2.5 text-2xs leading-relaxed text-ink-tertiary">
                    Storage is measured from disk rather than summed from stored byte
                    counts, so an orphaned file shows up instead of hiding.
                  </p>
                </Panel>

                <Panel eyebrow="Ingestion" title="Documents">
                  <ul className="space-y-1">
                    {Object.entries(d.documents.byStatus).map(([status, count]) => (
                      <li
                        key={status}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-ink-secondary">{status.toLowerCase()}</span>
                        <span className="font-mono tabular text-ink">{count}</span>
                      </li>
                    ))}
                  </ul>
                  {d.documents.ocrFailures > 0 && (
                    <p className="mt-2 text-2xs text-status-elevated">
                      {d.documents.ocrFailures} document
                      {d.documents.ocrFailures === 1 ? "" : "s"} fell below the OCR
                      confidence floor and were not trusted for extraction.
                    </p>
                  )}
                </Panel>
              </div>
            </div>
          </>
        )}
      </div>
    </PageTransition>
  );
}

function QueueStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "neutral" | "accent" | "critical";
}) {
  return (
    <div className="rounded-sm border border-line-subtle bg-surface-2 px-2.5 py-2">
      <p className="label-micro">{label}</p>
      <p
        className={cn(
          "mt-1 font-mono text-lg font-medium tabular leading-none",
          tone === "critical" && value > 0
            ? "text-status-critical"
            : tone === "accent" && value > 0
              ? "text-accent"
              : "text-ink",
        )}
      >
        {value}
      </p>
    </div>
  );
}

function Row({
  icon: Icon,
  label,
  value,
  badge,
  tone = "neutral",
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  badge?: string;
  tone?: "neutral" | "stable" | "elevated" | "critical";
}) {
  return (
    <div className="flex items-center gap-2">
      <Icon className="size-3.5 shrink-0 text-ink-tertiary" />
      <dt className="shrink-0 text-xs text-ink-tertiary">{label}</dt>
      <dd className="ml-auto flex min-w-0 items-center gap-1.5">
        <Tooltip content={value}>
          <span className="truncate font-mono text-xs text-ink">{value}</span>
        </Tooltip>
        {badge && <Badge tone={tone}>{badge}</Badge>}
      </dd>
    </div>
  );
}
