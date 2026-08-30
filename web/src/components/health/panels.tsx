"use client";

import type { EvaluationMetric, PipelineThroughput } from "@/types";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/data/panel";
import { ThroughputBarChart } from "@/components/data/lazy-charts";
import { Tooltip } from "@/components/primitives/tooltip";

export function ThroughputChart({ data }: { data: PipelineThroughput[] }) {
  return (
    <Panel
      eyebrow="Ingestion"
      title="Documents processed"
      description="Last 24 hours, 2-hour buckets"
    >
      <div className="h-52 w-full">
        <ThroughputBarChart data={data} />
      </div>
      <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        {[
          ["Ingested", "hsl(var(--accent))"],
          ["OCR required", "hsl(var(--status-info))"],
          ["Failed", "hsl(var(--status-critical))"],
        ].map(([label, color]) => (
          <li key={label} className="flex items-center gap-1.5">
            <span
              className="size-1.5 rounded-full"
              style={{ background: color }}
              aria-hidden
            />
            <span className="text-2xs text-ink-tertiary">{label}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/**
 * Evaluation gates. A regression on groundedness or citation precision blocks
 * the release; speed regressions do not (docs/10 §6).
 */
export function EvaluationPanel({ metrics }: { metrics: EvaluationMetric[] }) {
  return (
    <Panel
      eyebrow="Model quality"
      title="Evaluation gates"
      description="Offline harness, run in CI on every prompt or model change."
      flush
    >
      <ul className="divide-y divide-line-subtle">
        {metrics.map((m) => {
          const lowerIsBetter = m.key === "false_escalation" || m.key === "ece";
          const pass = lowerIsBetter ? m.value <= m.gate : m.value >= m.gate;
          const pct =
            m.format === "percent" ? m.value : Math.min(1, m.value / (m.gate * 2));

          return (
            <li key={m.key} className="px-3.5 py-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <Tooltip content={m.description}>
                  <span className="text-xs text-ink">{m.label}</span>
                </Tooltip>
                <span className="flex shrink-0 items-baseline gap-2">
                  <span
                    className={cn(
                      "font-mono text-sm tabular",
                      pass ? "text-status-stable" : "text-status-critical",
                    )}
                  >
                    {m.format === "percent"
                      ? formatPercent(m.value, 1)
                      : m.value.toFixed(3)}
                  </span>
                  <span className="font-mono text-2xs text-ink-tertiary">
                    gate {lowerIsBetter ? "≤" : "≥"}{" "}
                    {m.format === "percent" ? formatPercent(m.gate, 0) : m.gate}
                  </span>
                </span>
              </div>
              <div className="relative mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface-3">
                <div
                  className={cn(
                    "h-full rounded-full",
                    pass ? "bg-status-stable" : "bg-status-critical",
                  )}
                  style={{ width: `${Math.min(100, pct * 100)}%` }}
                />
                <span
                  aria-hidden
                  className="absolute top-0 h-full w-px bg-ink/50"
                  style={{
                    left: `${Math.min(100, (m.format === "percent" ? m.gate : m.gate / (m.gate * 2)) * 100)}%`,
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** Custom SVG — a 7-bucket histogram does not need a charting library. */
export function OcrHistogram({
  buckets,
}: {
  buckets: { bucket: string; count: number }[];
}) {
  const max = Math.max(...buckets.map((b) => b.count));
  const belowFloor = buckets
    .filter((b) => Number(b.bucket.split("–")[0]) < 0.55)
    .reduce((s, b) => s + b.count, 0);

  return (
    <Panel
      eyebrow="Source quality"
      title="OCR confidence distribution"
      description="Pages processed in the last 24 hours"
    >
      <ul className="space-y-1.5">
        {buckets.map((b) => {
          const low = Number(b.bucket.split("–")[0]) < 0.55;
          return (
            <li key={b.bucket} className="flex items-center gap-2">
              <span className="w-14 shrink-0 font-mono text-2xs tabular text-ink-tertiary">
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
              <span className="w-8 shrink-0 text-right font-mono text-2xs tabular text-ink-secondary">
                {b.count}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2.5 border-t border-line-subtle pt-2.5 text-2xs leading-relaxed text-ink-tertiary">
        {belowFloor} pages fell below the 0.55 readability floor and were failed
        rather than indexed at low quality.
      </p>
    </Panel>
  );
}
