"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPercent } from "@/lib/format";
import { AnimatedNumber } from "@/components/motion/primitives";
import { Delta } from "@/components/state/indicators";
import { Tooltip } from "@/components/primitives/tooltip";

/**
 * Number formatting is a named variant, not a callback. Server Components
 * render these tiles, and a function prop cannot cross the server/client
 * boundary — the union keeps the whole tile serialisable.
 */
export type StatFormat = "int" | "decimal1" | "decimal2" | "percent1";

const FORMATTERS: Record<StatFormat, (v: number) => string> = {
  int: (v) => Math.round(v).toString(),
  decimal1: (v) => v.toFixed(1),
  decimal2: (v) => v.toFixed(2),
  percent1: (v) => formatPercent(v, 1),
};

export function StatTile({
  label,
  value,
  unit,
  delta,
  deltaFormat,
  deltaInvert,
  tone = "neutral",
  href,
  sparkline,
  hint,
  format,
}: {
  label: string;
  value: number;
  unit?: string;
  delta?: number;
  deltaFormat?: "number" | "percent";
  deltaInvert?: boolean;
  tone?: "neutral" | "accent" | "critical" | "elevated" | "stable";
  href?: string;
  sparkline?: number[];
  hint?: string;
  format?: StatFormat;
}) {
  const accentBar = {
    neutral: "bg-line",
    accent: "bg-accent",
    critical: "bg-status-critical",
    elevated: "bg-status-elevated",
    stable: "bg-status-stable",
  }[tone];

  const body = (
    <>
      <span
        aria-hidden
        className={cn(
          "absolute left-0 top-3 h-[calc(100%-1.5rem)] w-[2px] rounded-full transition-opacity duration-fast",
          accentBar,
          tone === "neutral" ? "opacity-50" : "opacity-90",
        )}
      />
      <div className="flex items-start justify-between gap-2">
        <p className="label-micro">{label}</p>
        {href && (
          <ArrowUpRight className="size-3.5 shrink-0 text-ink-tertiary transition-colors group-hover:text-accent" />
        )}
      </div>
      <div className="mt-2.5 flex items-baseline gap-1.5">
        <span className="font-mono text-2xl font-medium leading-none tracking-[-0.02em] text-ink">
          <AnimatedNumber value={value} format={FORMATTERS[format ?? "int"]} />
        </span>
        {unit && <span className="text-xs text-ink-tertiary">{unit}</span>}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        {delta !== undefined ? (
          <span className="flex items-center gap-1.5">
            <Delta value={delta} format={deltaFormat} invert={deltaInvert} />
            <span className="text-2xs text-ink-tertiary">vs last week</span>
          </span>
        ) : (
          <span />
        )}
        {sparkline && <Sparkline data={sparkline} tone={tone} />}
      </div>
    </>
  );

  const cls =
    "group relative block overflow-hidden rounded-md border border-line-subtle bg-surface-2 p-3.5 pl-4 shadow-lift-1 transition-[background-color,border-color,box-shadow,transform] duration-fast ease-out";

  const inner = href ? (
    <Link href={href} className={cn(cls, "hover:-translate-y-[2px] hover:border-line hover:bg-surface-3 hover:shadow-lift-2")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );

  return hint ? (
    <Tooltip content={hint} side="bottom">
      {inner}
    </Tooltip>
  ) : (
    inner
  );
}

/** Custom SVG sparkline — Recharts is overkill for a 32px trace. */
export function Sparkline({
  data,
  tone = "neutral",
  width = 56,
  height = 16,
}: {
  data: number[];
  tone?: "neutral" | "accent" | "critical" | "elevated" | "stable";
  width?: number;
  height?: number;
}) {
  if (data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => {
    const x = (i / (data.length - 1)) * width;
    const y = height - ((v - min) / span) * (height - 2) - 1;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const stroke = {
    neutral: "hsl(var(--text-tertiary))",
    accent: "hsl(var(--accent))",
    critical: "hsl(var(--status-critical))",
    elevated: "hsl(var(--status-elevated))",
    stable: "hsl(var(--status-stable))",
  }[tone];

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
      aria-hidden
    >
      <polyline
        points={pts.join(" ")}
        fill="none"
        stroke={stroke}
        strokeWidth={1.25}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.85}
      />
      <circle
        cx={width}
        cy={height - ((data[data.length - 1] - min) / span) * (height - 2) - 1}
        r={1.6}
        fill={stroke}
      />
    </svg>
  );
}
