"use client";

import * as React from "react";
import { CircleHelp, Minus } from "lucide-react";
import type { MetricDto } from "@/lib/api";
import { formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/primitives/tooltip";

/**
 * Renders one measurement.
 *
 * The unavailable branch is the point of this component. A metric with no
 * sample is drawn as an explicit absence with the reason attached — never as
 * 0.00, which would read as a catastrophic score rather than as silence.
 */
export function MetricTile({ metric }: { metric: MetricDto }) {
  if (!metric.available) {
    return (
      <div className="relative overflow-hidden rounded-md border border-dashed border-line bg-surface-2/60 p-3">
        <div className="flex items-start justify-between gap-2">
          <p className="label-micro">{metric.label}</p>
          <Tooltip content="Not measurable yet — see the reason below">
            <CircleHelp className="size-3.5 shrink-0 text-ink-tertiary" />
          </Tooltip>
        </div>
        <div className="mt-2.5 flex items-center gap-1.5">
          <Minus className="size-4 text-ink-disabled" aria-hidden />
          <span className="font-mono text-xs uppercase tracking-[0.1em] text-ink-tertiary">
            unavailable
          </span>
        </div>
        <p className="mt-2 text-2xs leading-relaxed text-ink-tertiary text-pretty">
          {metric.reason}
        </p>
      </div>
    );
  }

  const value = metric.value ?? 0;
  const gated = metric.gate !== null;
  const meetsGate =
    !gated ||
    (metric.higherIsBetter ? value >= metric.gate! : value <= metric.gate!);

  return (
    <div className="relative overflow-hidden rounded-md border border-line-subtle bg-surface-2 p-3">
      <span
        aria-hidden
        className={cn(
          "absolute left-0 top-3 h-[calc(100%-1.5rem)] w-[2px] rounded-full",
          gated ? (meetsGate ? "bg-status-stable" : "bg-status-critical") : "bg-line",
        )}
      />
      <div className="flex items-start justify-between gap-2 pl-1.5">
        <p className="label-micro">{metric.label}</p>
        {metric.description && (
          <Tooltip content={metric.description}>
            <CircleHelp className="size-3.5 shrink-0 text-ink-tertiary" />
          </Tooltip>
        )}
      </div>
      <p className="mt-2 pl-1.5 font-mono text-xl font-medium leading-none tracking-[-0.02em] text-ink">
        {formatMetric(value, metric.unit)}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-1.5 font-mono text-2xs text-ink-tertiary">
        {metric.sampleSize !== null && <span>n={formatNumber(metric.sampleSize)}</span>}
        {gated && (
          <span className={meetsGate ? "text-status-stable" : "text-status-critical"}>
            gate {metric.higherIsBetter ? "≥" : "≤"} {formatMetric(metric.gate!, metric.unit)}
          </span>
        )}
      </div>
    </div>
  );
}

export function formatMetric(value: number, unit: string): string {
  switch (unit) {
    case "ratio":
      return formatPercent(value, 1);
    case "ms":
      return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
    case "usd":
      return `$${value.toFixed(4)}`;
    case "tokens":
    case "count":
      return formatNumber(Math.round(value));
    default:
      return Number.isInteger(value) ? formatNumber(value) : value.toFixed(3);
  }
}

export function MetricGrid({ metrics }: { metrics: MetricDto[] }) {
  if (metrics.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-line bg-surface-2/60 px-3 py-4 text-xs text-ink-tertiary">
        Nothing in this family has been measured yet.
      </p>
    );
  }
  return (
    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map((m) => (
        <MetricTile key={m.key} metric={m} />
      ))}
    </div>
  );
}
