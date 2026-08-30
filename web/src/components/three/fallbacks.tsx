"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Link2 } from "lucide-react";
import type {
  CaseGraph,
  ConstellationLink,
  ConstellationNode,
  RetrievalChunk,
} from "@/types";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { RiskPill } from "@/components/state/indicators";

/**
 * Lossless 2D equivalents. These are not degraded views — they carry every
 * variable the 3D scene encodes, which is the rule that makes the 3D layer
 * optional rather than load-bearing (docs/15 §1).
 */

/* --------------------------------------------------- constellation table -- */

export function ConstellationFallback({
  nodes,
  links,
  selectedId,
  onSelect,
}: {
  nodes: ConstellationNode[];
  links: ConstellationLink[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const linkCount = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const l of links) {
      m.set(l.from, (m.get(l.from) ?? 0) + 1);
      m.set(l.to, (m.get(l.to) ?? 0) + 1);
    }
    return m;
  }, [links]);

  const sorted = React.useMemo(
    () => [...nodes].sort((a, b) => b.riskScore - a.riskScore),
    [nodes],
  );

  return (
    <div className="h-full min-h-0 overflow-auto rounded-md border border-line-subtle">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">
          Case constellation as a table: risk score, age, AI confidence, document
          count and cross-case entity links.
        </caption>
        <thead className="sticky top-0 z-10 bg-surface-1/95 backdrop-blur-sm">
          <tr className="border-b border-line-subtle">
            {["Case", "Risk", "Age", "Confidence", "Docs", "Links"].map((h) => (
              <th key={h} scope="col" className="label-micro px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((n) => (
            <tr
              key={n.id}
              onClick={() => onSelect(n.id === selectedId ? null : n.id)}
              className={cn(
                "cursor-pointer border-b border-line-subtle transition-colors duration-fast",
                selectedId === n.id
                  ? "bg-accent/[0.07]"
                  : "hover:bg-surface-3/60",
              )}
            >
              <td className="px-3 py-2">
                <p className="font-mono text-xs text-ink">{n.caseNumber}</p>
                <p className="truncate text-xs text-ink-tertiary">{n.title}</p>
              </td>
              <td className="px-3 py-2">
                <RiskPill band={n.riskBand} score={n.riskScore} size="xs" />
              </td>
              <td className="px-3 py-2 font-mono text-xs tabular text-ink-secondary">
                {n.ageDays}d
              </td>
              <td className="px-3 py-2 font-mono text-xs tabular text-ink-secondary">
                {n.confidence.toFixed(2)}
              </td>
              <td className="px-3 py-2 font-mono text-xs tabular text-ink-secondary">
                {n.documents}
              </td>
              <td className="px-3 py-2">
                {linkCount.get(n.id) ? (
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-accent">
                    <Link2 className="size-3" />
                    {linkCount.get(n.id)}
                  </span>
                ) : (
                  <span className="text-xs text-ink-disabled">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------ evidence graph 2D -- */

const KIND_LABEL: Record<string, string> = {
  document: "Documents",
  entity: "Entities",
  finding: "Findings",
  policy: "Policy clauses",
  contradiction: "Contradictions",
};

export function GraphFallback({
  graph,
  selectedId,
  onSelect,
}: {
  graph: CaseGraph;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const degree = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const e of graph.edges) {
      m.set(e.from, (m.get(e.from) ?? 0) + 1);
      m.set(e.to, (m.get(e.to) ?? 0) + 1);
    }
    return m;
  }, [graph.edges]);

  const nodes = graph.nodes;
  const grouped = React.useMemo(() => {
    const g: Record<string, typeof nodes> = {};
    for (const n of nodes) (g[n.kind] ||= []).push(n);
    return g;
  }, [nodes]);

  const order = ["contradiction", "finding", "document", "entity", "policy"];

  return (
    <div className="h-full min-h-0 space-y-4 overflow-auto pr-1">
      {order.map((kind) => {
        const items = grouped[kind];
        if (!items?.length) return null;
        return (
          <section key={kind}>
            <h3 className="label-micro mb-1.5">
              {KIND_LABEL[kind]} · {items.length}
            </h3>
            <ul className="space-y-1">
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(n.id === selectedId ? null : n.id)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-sm border px-2.5 py-1.5 text-left transition-colors duration-fast",
                      selectedId === n.id
                        ? "border-accent/40 bg-accent/[0.07]"
                        : "border-line-subtle bg-surface-2 hover:border-line hover:bg-surface-3",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        n.status === "critical"
                          ? "bg-status-critical"
                          : n.status === "warn"
                            ? "bg-status-elevated"
                            : n.status === "processing"
                              ? "bg-status-info"
                              : "bg-ink-tertiary",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-ink">{n.label}</span>
                      {n.sublabel && (
                        <span className="block truncate font-mono text-2xs text-ink-tertiary">
                          {n.sublabel}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-mono text-2xs text-ink-tertiary">
                      {degree.get(n.id) ?? 0} link{(degree.get(n.id) ?? 0) === 1 ? "" : "s"}
                    </span>
                    {n.href && (
                      <Link
                        href={n.href}
                        onClick={(e) => e.stopPropagation()}
                        className="shrink-0 text-ink-tertiary transition-colors hover:text-accent"
                        aria-label={`Open ${n.label}`}
                      >
                        <ArrowRight className="size-3.5" />
                      </Link>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------- retrieval result list -- */

export function RetrievalFallback({
  chunks,
  selectedId,
  onSelect,
}: {
  chunks: RetrievalChunk[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const retrieved = chunks.filter((c) => c.retrieved).sort((a, b) => b.relevance - a.relevance);
  const excluded = chunks.filter((c) => !c.retrieved && c.content).length;

  return (
    <div className="h-full min-h-0 space-y-2 overflow-auto pr-1">
      {retrieved.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => onSelect(c.id === selectedId ? null : c.id)}
          className={cn(
            "block w-full rounded-sm border p-2.5 text-left transition-colors duration-fast",
            selectedId === c.id
              ? "border-accent/40 bg-accent/[0.07]"
              : "border-line-subtle bg-surface-2 hover:border-line hover:bg-surface-3",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-2xs text-ink-tertiary">
              {c.documentName} · p.{c.page}
              {c.sectionPath && ` · ${c.sectionPath}`}
            </span>
            <span className="shrink-0 font-mono text-2xs tabular text-accent">
              {c.relevance.toFixed(2)}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">{c.content}</p>
          <div className="mt-2 h-0.5 w-full overflow-hidden rounded-full bg-surface-3">
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${c.relevance * 100}%` }}
            />
          </div>
        </button>
      ))}
      <p className="pt-1 font-mono text-2xs text-ink-tertiary">
        {excluded} chunk{excluded === 1 ? "" : "s"} scored below the retrieval
        threshold ({formatPercent(0.35, 0)}) and were excluded from the answer.
      </p>
    </div>
  );
}
