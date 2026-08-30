"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  FlaskConical,
  GitCompareArrows,
  ListChecks,
  Lock,
  Minus,
  X,
} from "lucide-react";
import {
  api,
  type ExperimentComparisonDto,
  type ExperimentDto,
  type ReviewStatsDto,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/primitives/badge";
import { Button } from "@/components/primitives/button";
import { Segmented } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { Panel, SectionHeading } from "@/components/data/panel";
import { PageTransition } from "@/components/motion/primitives";
import { EmptyState, ErrorState, SkeletonRows, SkeletonTiles } from "@/components/feedback/states";
import { MetricGrid, formatMetric } from "@/components/lab/metric-tile";
import { ExperimentRunner } from "@/components/lab/experiment-runner";
import { ComparisonTable, configSummary } from "@/components/lab/comparison-table";
import { useAction, useResource } from "@/hooks/use-resource";

const GROUPS = [
  {
    key: "retrieval" as const,
    title: "Retrieval",
    description:
      "Measured over the searches actually run in this window. Recall and MRR need gold labels and come from an experiment instead.",
  },
  {
    key: "rag" as const,
    title: "Answer quality",
    description:
      "Grounding is structural: a citation survives only if the quote is contained in, or lexically entailed by, the chunk it points at.",
  },
  {
    key: "document" as const,
    title: "Document pipeline",
    description: "Extraction, OCR and embedding outcomes across every stored document.",
  },
  {
    key: "system" as const,
    title: "System",
    description: "Request latency and error rate from the metrics middleware.",
  },
  {
    key: "cost" as const,
    title: "Cost",
    description:
      "Token counts are recorded per call. Money is reported only when the provider publishes a price — a local model has no per-token cost to report.",
  },
];

const WINDOWS = [
  { value: "24", label: "24h" },
  { value: "168", label: "7d" },
  { value: "720", label: "30d" },
];

export default function LabPage() {
  const { can } = useAuth();
  const [hours, setHours] = React.useState("24");
  const [selected, setSelected] = React.useState<string[]>([]);
  const [comparison, setComparison] = React.useState<ExperimentComparisonDto | null>(null);

  const allowed = can("ops:read");

  const metrics = useResource(
    () => (allowed ? api.labMetrics(Number(hours)) : Promise.reject(new Error("forbidden"))),
    [hours, allowed],
    { enabled: allowed },
  );
  const evalSets = useResource(() => api.evalSets(), [], { enabled: allowed });
  const experiments = useResource(() => api.experiments(), [], { enabled: allowed });
  const agreement = useResource(() => api.reviewStats(), [], { enabled: allowed });

  const compare = useAction(() => api.compareExperiments(selected), {
    onSuccess: setComparison,
  });

  if (!allowed) {
    return (
      <PageTransition className="h-full overflow-y-auto">
        <div className="mx-auto max-w-3xl p-6">
          <Panel flush>
            <EmptyState
              icon={Lock}
              title="Evaluation Lab not available"
              description="Measuring the system requires ops:read. Reviewers and admins have it."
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

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      setComparison(null);
      return next;
    });

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[90rem] space-y-5 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Evaluation"
          title="Evaluation Lab"
          description="Everything here is measured from stored telemetry or from grading a labelled set. A number that cannot be computed is shown as unavailable with its reason, never as zero."
          actions={
            <div className="flex items-center gap-2">
              <Segmented
                label="Measurement window"
                value={hours}
                onChange={setHours}
                options={WINDOWS}
              />
              <ExperimentRunner
                evalSets={evalSets.data ?? []}
                onComplete={() => experiments.reload()}
              />
            </div>
          }
        />

        {metrics.error ? (
          <ErrorState
            title="Could not load metrics"
            description={metrics.error.message}
            onRetry={metrics.reload}
          />
        ) : metrics.initial ? (
          <SkeletonTiles count={8} />
        ) : (
          <div className="space-y-5">
            {GROUPS.map((g) => (
              <section key={g.key} className="space-y-2.5">
                <div>
                  <h2 className="text-sm font-medium tracking-[-0.005em] text-ink">
                    {g.title}
                  </h2>
                  <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-ink-secondary">
                    {g.description}
                  </p>
                </div>
                <MetricGrid metrics={metrics.data!.groups[g.key] ?? []} />
              </section>
            ))}
          </div>
        )}

        {/* ----------------------------------------------- agreement --- */}

        <AgreementPanel stats={agreement.data} loading={agreement.initial} />

        {/* ------------------------------------------------ eval sets --- */}

        <EvalSetPanel
          sets={evalSets.data ?? []}
          loading={evalSets.initial}
        />

        {/* ----------------------------------------------- experiments --- */}

        <Panel
          eyebrow="A/B"
          title={`Experiments · ${(experiments.data ?? []).length}`}
          description="Same questions, different configuration."
          actions={
            <Button
              size="xs"
              variant={selected.length >= 2 ? "primary" : "secondary"}
              disabled={selected.length < 2 || compare.pending}
              onClick={() => compare.run()}
            >
              <GitCompareArrows />
              Compare {selected.length > 0 ? `(${selected.length})` : ""}
            </Button>
          }
          flush
        >
          {experiments.initial ? (
            <div className="p-3.5">
              <SkeletonRows rows={3} height="h-16" />
            </div>
          ) : (experiments.data ?? []).length === 0 ? (
            <EmptyState
              icon={FlaskConical}
              title="No experiment has been run"
              description="An experiment grades every question in an evaluation set through the real retrieval and answer path, then stores the configuration alongside the result."
              coverage={
                (evalSets.data ?? []).length > 0
                  ? `${(evalSets.data ?? [])[0].itemCount} graded questions ready`
                  : undefined
              }
            />
          ) : (
            <ul className="divide-y divide-line-subtle">
              {experiments.data!.map((e) => (
                <li key={e.id}>
                  <ExperimentRow
                    experiment={e}
                    selected={selected.includes(e.id)}
                    onToggle={() => toggle(e.id)}
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {comparison && (
          <Panel
            eyebrow="Aligned on shared metrics"
            title="Comparison"
            actions={
              <Button size="xs" variant="ghost" onClick={() => setComparison(null)}>
                <X />
                Clear
              </Button>
            }
          >
            <ComparisonTable comparison={comparison} />
          </Panel>
        )}

        {compare.error && (
          <ErrorState
            title="Could not compare"
            description={compare.error.message}
            compact
          />
        )}
      </div>
    </PageTransition>
  );
}

function ExperimentRow({
  experiment,
  selected,
  onToggle,
}: {
  experiment: ExperimentDto;
  selected: boolean;
  onToggle: () => void;
}) {
  const headline = ["recall_at_k", "mrr", "citation_correctness", "faithfulness"]
    .map((k) => experiment.metrics[k])
    .filter((m): m is NonNullable<typeof m> => Boolean(m));

  return (
    <div
      className={cn(
        "flex flex-wrap items-start gap-x-4 gap-y-2 px-3.5 py-3 transition-colors",
        selected && "bg-accent/[0.05]",
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={`Select ${experiment.name} for comparison`}
        onClick={onToggle}
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-xs border transition-colors",
          selected
            ? "border-accent bg-accent text-accent-contrast"
            : "border-line-strong hover:border-accent/60",
        )}
      >
        {selected && <Check className="size-3" />}
      </button>

      <div className="min-w-[14rem] flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-medium text-ink">{experiment.name}</h3>
          <Badge tone={experiment.status === "SUCCEEDED" ? "stable" : "critical"}>
            {experiment.status.toLowerCase()}
          </Badge>
          <span className="font-mono text-2xs text-ink-tertiary">
            {configSummary(experiment.config)}
          </span>
        </div>
        <p className="mt-0.5 font-mono text-2xs text-ink-tertiary">
          {formatNumber(experiment.itemCount)} questions ·{" "}
          {(experiment.durationMs / 1000).toFixed(1)}s ·{" "}
          {formatDateTime(experiment.createdAt)}
        </p>
        {experiment.error && (
          <p className="mt-1 text-xs text-status-critical">{experiment.error}</p>
        )}
      </div>

      <dl className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {headline.map((m) => (
          <div key={m.key} className="text-right">
            <dt className="label-micro">{m.label}</dt>
            <dd className="font-mono text-xs tabular text-ink">
              {m.available && m.value !== null ? (
                formatMetric(m.value, m.unit)
              ) : (
                <Tooltip content={m.reason ?? "Not measured"}>
                  <span className="text-ink-disabled">—</span>
                </Tooltip>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The override rate: how often a human reached a different conclusion from the
 * recommendation. It belongs in the Lab because it is a quality metric about
 * the model, not a workload metric about the queue — and it is the only one
 * here that no amount of retrieval tuning can move.
 */
function AgreementPanel({
  stats,
  loading,
}: {
  stats: ReviewStatsDto | undefined;
  loading: boolean;
}) {
  if (loading) return <SkeletonRows rows={1} height="h-20" />;

  return (
    <Panel
      eyebrow="Human agreement"
      title="Override rate"
      description="Derived server-side by comparing each reviewer's final action against the recommendation. A reviewer cannot file an override as an agreement."
    >
      {!stats?.available ? (
        <div className="rounded-md border border-dashed border-line bg-surface-2/60 p-3">
          <div className="flex items-center gap-1.5">
            <Minus className="size-4 text-ink-disabled" aria-hidden />
            <span className="font-mono text-xs uppercase tracking-[0.1em] text-ink-tertiary">
              unavailable
            </span>
          </div>
          <p className="mt-2 text-2xs leading-relaxed text-ink-tertiary">
            {stats?.reason ?? "No review decision has been recorded yet."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-3">
            <AgreementStat
              label="Accepted"
              value={stats.acceptanceRate ?? 0}
              tone="stable"
            />
            <AgreementStat
              label="Overridden"
              value={stats.overrideRate ?? 0}
              tone="elevated"
              higherIsWorse
            />
            <div className="rounded-md border border-line-subtle bg-surface-2 p-3">
              <p className="label-micro">Median time on task</p>
              <p className="mt-2 font-mono text-xl font-medium leading-none text-ink">
                {stats.medianReviewSeconds !== null &&
                stats.medianReviewSeconds !== undefined
                  ? `${stats.medianReviewSeconds}s`
                  : "—"}
              </p>
              <p className="mt-2 font-mono text-2xs text-ink-tertiary">
                n={formatNumber(stats.total)}
              </p>
            </div>
          </div>

          {stats.byAgreement && (
            <ul className="flex flex-wrap gap-1.5">
              {Object.entries(stats.byAgreement).map(([key, count]) => (
                <li
                  key={key}
                  className="rounded-xs border border-line bg-surface-3 px-1.5 font-mono text-2xs text-ink-tertiary"
                >
                  {key.toLowerCase()} {count}
                </li>
              ))}
            </ul>
          )}

          <p className="text-2xs leading-relaxed text-ink-tertiary">
            A high override rate is not automatically bad — it can mean reviewers
            are engaging rather than rubber-stamping. It is bad when it moves
            without the recommendation changing.
          </p>
        </div>
      )}
    </Panel>
  );
}

function AgreementStat({
  label,
  value,
  tone,
  higherIsWorse,
}: {
  label: string;
  value: number;
  tone: "stable" | "elevated";
  higherIsWorse?: boolean;
}) {
  return (
    <div className="relative overflow-hidden rounded-md border border-line-subtle bg-surface-2 p-3">
      <span
        aria-hidden
        className={cn(
          "absolute left-0 top-3 h-[calc(100%-1.5rem)] w-[2px] rounded-full",
          tone === "stable" ? "bg-status-stable" : "bg-status-elevated",
        )}
      />
      <p className="label-micro pl-1.5">{label}</p>
      <p className="mt-2 pl-1.5 font-mono text-xl font-medium leading-none tracking-[-0.02em] text-ink">
        {formatPercent(value, 1)}
      </p>
      <p className="mt-2 pl-1.5 font-mono text-2xs text-ink-tertiary">
        {higherIsWorse ? "lower is calmer" : "of all decisions"}
      </p>
    </div>
  );
}

function EvalSetPanel({
  sets,
  loading,
}: {
  sets: { id: string; name: string; itemCount: number; description: string | null; isDefault: boolean }[];
  loading: boolean;
}) {
  return (
    <Panel
      eyebrow="Ground truth"
      title={`Evaluation sets · ${sets.length}`}
      description="Gold labels reference documents, not chunks, so they survive a change of chunking strategy."
      flush
    >
      {loading ? (
        <div className="p-3.5">
          <SkeletonRows rows={2} height="h-12" />
        </div>
      ) : sets.length === 0 ? (
        <EmptyState
          compact
          icon={ListChecks}
          title="No labelled set"
          description="Without gold labels there is no Recall@K to report — which is why the retrieval group above marks those metrics unavailable rather than guessing."
        />
      ) : (
        <ul className="divide-y divide-line-subtle">
          {sets.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm text-ink">
                  {s.name}
                  {s.isDefault && <Badge tone="outline">default</Badge>}
                </p>
                {s.description && (
                  <p className="mt-0.5 truncate text-xs text-ink-tertiary">
                    {s.description}
                  </p>
                )}
              </div>
              <span className="font-mono text-xs tabular text-ink-secondary">
                {s.itemCount} questions
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
