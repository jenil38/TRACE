"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { PipelineThroughput } from "@/types";

/**
 * The only module that statically imports recharts, loaded via next/dynamic by
 * its consumers. Same reasoning as three/canvas-host: a charting library in the
 * initial payload of every dashboard route is ~110 kB nobody asked for.
 */

const AXIS = {
  tick: { fontSize: 10, fill: "hsl(var(--text-tertiary))" },
  axisLine: false as const,
  tickLine: false as const,
};

const TOOLTIP_STYLE = {
  background: "hsl(var(--surface-4))",
  border: "1px solid hsl(var(--line-strong))",
  borderRadius: 6,
  fontSize: 11,
  fontFamily: "var(--font-mono)",
};

export function ConfidenceAreaChart({
  data,
}: {
  data: { day: string; confidence: number; volume: number }[];
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -24 }}>
        <defs>
          <linearGradient id="confGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="hsl(var(--accent))" stopOpacity={0.28} />
            <stop offset="100%" stopColor="hsl(var(--accent))" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid
          stroke="hsl(var(--line-subtle))"
          strokeDasharray="2 4"
          vertical={false}
        />
        <XAxis dataKey="day" {...AXIS} />
        <YAxis
          domain={[0.8, 0.9]}
          tickFormatter={(v: number) => v.toFixed(2)}
          {...AXIS}
        />
        <RTooltip
          cursor={{ stroke: "hsl(var(--line))", strokeWidth: 1 }}
          contentStyle={TOOLTIP_STYLE}
          labelStyle={{ color: "hsl(var(--text-tertiary))" }}
          formatter={(v: number | string) => [Number(v).toFixed(3), "confidence"]}
        />
        <Area
          type="monotone"
          dataKey="confidence"
          stroke="hsl(var(--accent))"
          strokeWidth={1.5}
          fill="url(#confGrad)"
          dot={false}
          activeDot={{ r: 3, fill: "hsl(var(--accent))" }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function ThroughputBarChart({ data }: { data: PipelineThroughput[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -22 }}>
        <CartesianGrid
          stroke="hsl(var(--line-subtle))"
          strokeDasharray="2 4"
          vertical={false}
        />
        <XAxis dataKey="hour" {...AXIS} />
        <YAxis {...AXIS} />
        <RTooltip
          cursor={{ fill: "hsl(var(--surface-3))" }}
          contentStyle={TOOLTIP_STYLE}
        />
        <Bar dataKey="ingested" stackId="a" fill="hsl(var(--accent))" opacity={0.75} />
        <Bar dataKey="ocr" stackId="a" fill="hsl(var(--status-info))" opacity={0.6} />
        <Bar
          dataKey="failed"
          stackId="a"
          fill="hsl(var(--status-critical))"
          opacity={0.9}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
