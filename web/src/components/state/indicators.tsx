"use client";

import * as React from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Loader2,
  XCircle,
} from "lucide-react";
import type {
  CaseState,
  DocumentStatus,
  FindingStatus,
  RiskBand,
  Severity,
} from "@/types";
import { CASE_STATE_LABEL, confidenceLabel, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/primitives/tooltip";

/* --------------------------------------------------------------- status dot */

const DOT_TONE = {
  ok: "bg-status-stable",
  warn: "bg-status-elevated",
  critical: "bg-status-critical",
  neutral: "bg-status-neutral",
  live: "bg-accent",
} as const;

export function StatusDot({
  tone,
  pulse,
  className,
  label,
}: {
  tone: keyof typeof DOT_TONE;
  pulse?: boolean;
  className?: string;
  label?: string;
}) {
  return (
    <span className={cn("relative inline-flex size-1.5 shrink-0", className)}>
      <span className={cn("size-1.5 rounded-full", DOT_TONE[tone])} />
      {pulse && (
        <span
          aria-hidden
          className={cn(
            "absolute inset-0 animate-pulse-ring rounded-full",
            DOT_TONE[tone],
          )}
        />
      )}
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

/* ----------------------------------------------------------------- risk pill */

const BAND_STYLE: Record<RiskBand, { cls: string; label: string }> = {
  LOW: { cls: "border-status-stable/40 bg-status-stable/10 text-status-stable", label: "Low" },
  GUARDED: {
    cls: "border-status-guarded/40 bg-status-guarded/10 text-status-guarded",
    label: "Guarded",
  },
  ELEVATED: {
    cls: "border-status-elevated/40 bg-status-elevated/10 text-status-elevated",
    label: "Elevated",
  },
  HIGH: { cls: "border-status-high/40 bg-status-high/10 text-status-high", label: "High" },
  CRITICAL: {
    cls: "border-status-critical/45 bg-status-critical/12 text-status-critical",
    label: "Critical",
  },
};

/**
 * Risk is never colour alone — the numeric score is always present, which is
 * what makes it readable under any colour-vision deficiency.
 */
export function RiskPill({
  band,
  score,
  size = "sm",
  className,
}: {
  band: RiskBand;
  score: number;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const s = BAND_STYLE[band];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-xs border font-medium",
        size === "xs" && "h-4 px-1 text-2xs",
        size === "sm" && "h-5 px-1.5 text-2xs",
        size === "md" && "h-6 px-2 text-xs",
        s.cls,
        className,
      )}
    >
      <span className="uppercase tracking-[0.06em]">{s.label}</span>
      <span className="font-mono tabular tracking-tight opacity-80">{score}</span>
    </span>
  );
}

/* ---------------------------------------------------------------- state pill */

const STATE_TONE: Record<CaseState, string> = {
  DRAFT: "border-line bg-surface-3 text-ink-tertiary",
  INTAKE: "border-status-info/35 bg-status-info/10 text-status-info",
  ANALYSIS: "border-accent/35 bg-accent/10 text-accent",
  BLOCKED: "border-status-high/40 bg-status-high/10 text-status-high",
  IN_REVIEW: "border-status-elevated/40 bg-status-elevated/10 text-status-elevated",
  READY_FOR_DECISION:
    "border-status-stable/40 bg-status-stable/10 text-status-stable",
  DECIDED: "border-line bg-surface-3 text-ink-secondary",
  CLOSED: "border-line bg-surface-3 text-ink-tertiary",
  WITHDRAWN: "border-line bg-surface-3 text-ink-tertiary",
};

export function StatePill({
  state,
  className,
}: {
  state: CaseState;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1.5 rounded-xs border px-1.5 text-2xs font-medium uppercase tracking-[0.06em]",
        STATE_TONE[state],
        className,
      )}
    >
      {state === "IN_REVIEW" && <StatusDot tone="warn" pulse />}
      {state === "ANALYSIS" && <StatusDot tone="live" />}
      {CASE_STATE_LABEL[state]}
    </span>
  );
}

/* ------------------------------------------------------------ confidence bar */

/**
 * Confidence rendered against its two decision thresholds, so the number is
 * legible as a *policy position*, not just a value: below 0.70 forces review,
 * at or above 0.92 auto-accepts.
 */
export function ConfidenceBar({
  value,
  showThresholds = true,
  showLabel = true,
  className,
}: {
  value: number;
  showThresholds?: boolean;
  showLabel?: boolean;
  className?: string;
}) {
  const tone =
    value >= 0.92
      ? "bg-status-stable"
      : value >= 0.7
        ? "bg-status-elevated"
        : "bg-status-critical";

  return (
    <div className={cn("space-y-1", className)}>
      {showLabel && (
        <div className="flex items-baseline justify-between gap-2">
          <span className="label-micro">Confidence</span>
          <span className="font-mono text-xs tabular text-ink">
            {value.toFixed(2)}
            <span className="ml-1.5 text-ink-tertiary">{confidenceLabel(value)}</span>
          </span>
        </div>
      )}
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
        <div
          className={cn("h-full rounded-full transition-[width] duration-base ease-precise", tone)}
          style={{ width: `${value * 100}%` }}
        />
        {showThresholds && (
          <>
            <Threshold at={0.7} label="τ_review 0.70" />
            <Threshold at={0.92} label="τ_auto 0.92" />
          </>
        )}
      </div>
    </div>
  );
}

function Threshold({ at, label }: { at: number; label: string }) {
  return (
    <Tooltip content={label}>
      <span
        className="absolute top-0 h-full w-px bg-ink/45"
        style={{ left: `${at * 100}%` }}
        aria-hidden
      />
    </Tooltip>
  );
}

/* ------------------------------------------------------------ finding status */

export function FindingStatusMark({ status }: { status: FindingStatus }) {
  const map: Record<
    FindingStatus,
    { icon: React.ReactNode; label: string; cls: string }
  > = {
    ACCEPTED: {
      icon: <CheckCircle2 className="size-3.5" />,
      label: "Accepted",
      cls: "text-status-stable",
    },
    PROPOSED: {
      icon: <CircleDashed className="size-3.5" />,
      label: "Proposed",
      cls: "text-ink-tertiary",
    },
    REJECTED: {
      icon: <XCircle className="size-3.5" />,
      label: "Rejected",
      cls: "text-ink-disabled",
    },
    DISPUTED: {
      icon: <AlertTriangle className="size-3.5" />,
      label: "Disputed",
      cls: "text-status-high",
    },
    SUPERSEDED: {
      icon: <CircleDashed className="size-3.5" />,
      label: "Superseded",
      cls: "text-ink-disabled",
    },
  };
  const m = map[status];
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", m.cls)}>
      {m.icon}
      {m.label}
    </span>
  );
}

/* ------------------------------------------------------------ severity mark */

export function SeverityMark({ severity }: { severity: Severity }) {
  const map = {
    HIGH: {
      icon: <AlertOctagon className="size-3.5" />,
      cls: "text-status-critical",
      label: "High severity",
    },
    MEDIUM: {
      icon: <AlertTriangle className="size-3.5" />,
      cls: "text-status-elevated",
      label: "Medium severity",
    },
    LOW: {
      icon: <CircleDashed className="size-3.5" />,
      cls: "text-status-guarded",
      label: "Low severity",
    },
  }[severity];
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", map.cls)}>
      {map.icon}
      <span className="uppercase tracking-[0.06em]">{severity}</span>
      <span className="sr-only">{map.label}</span>
    </span>
  );
}

/* ---------------------------------------------------------- document status */

export function DocumentStatusMark({
  status,
  compact,
}: {
  status: DocumentStatus;
  compact?: boolean;
}) {
  if (status === "READY")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-status-stable">
        <CheckCircle2 className="size-3.5" />
        {!compact && "Indexed"}
      </span>
    );
  if (status === "FAILED")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-status-critical">
        <XCircle className="size-3.5" />
        {!compact && "Failed"}
      </span>
    );
  if (status === "QUARANTINED")
    return (
      <span className="inline-flex items-center gap-1 text-xs text-status-critical">
        <AlertOctagon className="size-3.5" />
        {!compact && "Quarantined"}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-xs text-accent">
      <Loader2 className="size-3.5 animate-spin [animation-duration:1.6s]" />
      {!compact && status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  );
}

/* -------------------------------------------------------------- delta value */

export function Delta({
  value,
  format = "number",
  invert = false,
}: {
  value: number;
  format?: "number" | "percent";
  invert?: boolean;
}) {
  if (value === 0)
    return <span className="font-mono text-2xs text-ink-tertiary">—</span>;
  const positive = value > 0;
  const good = invert ? !positive : positive;
  return (
    <span
      className={cn(
        "font-mono text-2xs tabular",
        good ? "text-status-stable" : "text-status-high",
      )}
    >
      {positive ? "▲" : "▼"}{" "}
      {format === "percent"
        ? formatPercent(Math.abs(value), 1)
        : Math.abs(value)}
    </span>
  );
}
