"use client";

import * as React from "react";
import Link from "next/link";
import { Activity, ScanLine } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Panel, SectionHeading } from "@/components/data/panel";
import { StatTile } from "@/components/data/stat-tile";
import { PageTransition } from "@/components/motion/primitives";
import { StatusDot } from "@/components/state/indicators";
import { EmptyState, ErrorState, SkeletonTiles } from "@/components/feedback/states";
import { useResource } from "@/hooks/use-resource";

export default function HealthPage() {
  const { can } = useAuth();
  const health = useResource(
    () => (can("ops:read") ? api.health() : Promise.resolve(null)),
    [],
    { pollMs: 10_000 },
  );
  const jobs = useResource(
    () => (can("ops:read") ? api.listJobs(25) : Promise.resolve([])),
    [],
    { pollMs: 10_000 },
  );

  if (!can("ops:read")) {
    return (
      <PageTransition className="h-full overflow-y-auto">
        <div className="mx-auto max-w-3xl p-6">
          <Panel flush>
            <EmptyState
              icon={Activity}
              title="System health not available"
              description="Your role does not include ops:read."
              action={
                <Button asChild size="sm" variant="secondary">
                  <Link href="/command-center">Back to Command Center</Link>
                </Button>
              }
            />
          </Panel>
        </div>
      </PageTransition>
    );
  }

  const h = health.data;
  const jobRows = jobs.data ?? [];

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[100rem] space-y-4 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Platform"
          title="System health"
          description="Live pipeline telemetry, queue state and the configured intelligence stack. Polled every 10 seconds."
        />

        {health.error ? (
          <ErrorState
            title="Could not load health"
            description={health.error.message}
            onRetry={health.reload}
          />
        ) : !h ? (
          <SkeletonTiles count={4} />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile label="Queue depth" value={h.queueDepth} unit="jobs" tone="accent" />
              <StatTile
                label="Chunks indexed"
                value={h.chunkCount}
                tone="stable"
                hint={`${h.embeddingModel} · ${h.embeddingDim} dimensions`}
              />
              <StatTile
                label="Extraction failure rate"
                value={h.extractionFailureRate}
                format="percent1"
                tone="critical"
              />
              <StatTile
                label="Documents ready"
                value={h.documentsByStatus.READY ?? 0}
                tone="stable"
                hint={Object.entries(h.documentsByStatus)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(" · ")}
              />
            </div>

            <div className="grid gap-4 xl:grid-cols-3">
              <div className="space-y-4 xl:col-span-2">
                <Panel eyebrow="Services" title="Component status" flush>
                  <ul className="divide-y divide-line-subtle">
                    {h.services.map((s) => (
                      <li key={s.id} className="flex items-center gap-3 px-3.5 py-2.5">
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
                          <span className="block text-sm text-ink">{s.name}</span>
                          <span className="block truncate text-xs text-ink-tertiary">
                            {s.detail}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "shrink-0 rounded-xs border px-1.5 py-0.5 font-mono text-2xs uppercase",
                            s.status === "OPERATIONAL"
                              ? "border-status-stable/40 bg-status-stable/10 text-status-stable"
                              : s.status === "DEGRADED"
                                ? "border-status-elevated/40 bg-status-elevated/10 text-status-elevated"
                                : "border-status-critical/40 bg-status-critical/10 text-status-critical",
                          )}
                        >
                          {s.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Panel>

                <Panel
                  eyebrow="Background work"
                  title={`Job queue · ${jobRows.length}`}
                  description="Database-backed queue with bounded retries. A failed job keeps its error and attempt count."
                  flush
                >
                  {jobRows.length === 0 ? (
                    <p className="px-3.5 py-6 text-center text-xs text-ink-tertiary">
                      No jobs recorded.
                    </p>
                  ) : (
                    <ul className="divide-y divide-line-subtle">
                      {jobRows.map((j) => (
                        <li key={j.id} className="px-3.5 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-xs text-ink">
                              {j.task}
                            </span>
                            <span
                              className={cn(
                                "shrink-0 font-mono text-2xs uppercase",
                                j.status === "SUCCEEDED"
                                  ? "text-status-stable"
                                  : j.status === "FAILED"
                                    ? "text-status-critical"
                                    : j.status === "RUNNING"
                                      ? "text-accent"
                                      : "text-ink-tertiary",
                              )}
                            >
                              {j.status}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <div className="h-0.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                              <div
                                className={cn(
                                  "h-full rounded-full",
                                  j.status === "FAILED" ? "bg-status-critical" : "bg-accent",
                                )}
                                style={{ width: `${j.progress}%` }}
                              />
                            </div>
                            <span className="shrink-0 font-mono text-2xs text-ink-tertiary">
                              {j.stage ?? "—"} · {j.attempts}/{j.maxAttempts}
                            </span>
                          </div>
                          {j.error && (
                            <p className="mt-1 truncate font-mono text-2xs text-status-critical">
                              {j.error}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>

              <div className="space-y-4">
                <Panel eyebrow="Configuration" title="Intelligence stack">
                  <dl className="space-y-2">
                    {[
                      ["Embedding model", h.embeddingModel],
                      ["Dimensions", String(h.embeddingDim)],
                      ["OCR backend", h.ocrAvailable ? "available" : "not installed"],
                      ["τ_auto (auto-accept)", h.thresholds.tauAuto.toFixed(2)],
                      ["τ_review (force review)", h.thresholds.tauReview.toFixed(2)],
                      ["τ_retrieval (citable)", h.thresholds.tauRetrieval.toFixed(2)],
                    ].map(([k, v]) => (
                      <div key={k} className="flex items-baseline justify-between gap-3">
                        <dt className="text-xs text-ink-tertiary">{k}</dt>
                        <dd className="truncate font-mono text-xs text-ink">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  {!h.ocrAvailable && (
                    <p className="mt-3 border-t border-line-subtle pt-2.5 text-2xs leading-relaxed text-status-elevated">
                      No OCR backend is installed, so scanned documents fail with a
                      named <span className="font-mono">OCR_UNAVAILABLE</span> error
                      rather than producing empty text.
                    </p>
                  )}
                </Panel>

                <Panel
                  eyebrow="Source quality"
                  title="OCR confidence distribution"
                  description="Documents read by OCR, bucketed by mean page confidence"
                >
                  {h.ocrConfidenceBuckets.length === 0 ? (
                    <p className="text-xs text-ink-tertiary">
                      No document has required OCR yet.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {h.ocrConfidenceBuckets.map((b) => {
                        const max = Math.max(
                          ...h.ocrConfidenceBuckets.map((x) => x.count),
                          1,
                        );
                        const low = Number(b.bucket.split("–")[0]) < 0.55;
                        return (
                          <li key={b.bucket} className="flex items-center gap-2">
                            <span className="w-16 shrink-0 font-mono text-2xs tabular text-ink-tertiary">
                              {b.bucket}
                            </span>
                            <span className="h-3 flex-1 overflow-hidden rounded-xs bg-surface-3">
                              <span
                                className={cn(
                                  "block h-full rounded-xs",
                                  low ? "bg-status-critical/70" : "bg-accent/60",
                                )}
                                style={{ width: `${(b.count / max) * 100}%` }}
                              />
                            </span>
                            <span className="w-6 shrink-0 text-right font-mono text-2xs tabular text-ink-secondary">
                              {b.count}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <p className="mt-2.5 flex items-start gap-1.5 border-t border-line-subtle pt-2.5 text-2xs leading-relaxed text-ink-tertiary">
                    <ScanLine className="mt-0.5 size-3 shrink-0" />
                    Documents below the {formatPercent(0.55, 0)} readability floor are
                    failed rather than indexed at low quality.
                  </p>
                </Panel>
              </div>
            </div>
          </>
        )}
      </div>
    </PageTransition>
  );
}
