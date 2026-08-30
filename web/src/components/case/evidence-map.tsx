"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { CaseGraph } from "@/types";
import { api } from "@/lib/api";
import { seeded } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { Kbd } from "@/components/primitives/controls";
import { A11yProxy, SceneLegend, SceneWrapper } from "@/components/three/scene-wrapper";
import { GraphFallback } from "@/components/three/fallbacks";
import { EvidenceGraphScene } from "@/components/three/lazy";
import { ErrorState, SkeletonRows } from "@/components/feedback/states";
import { useCaseData } from "@/components/case/case-data";
import { useResource } from "@/hooks/use-resource";

const KINDS = [
  { key: "document", label: "Documents" },
  { key: "entity", label: "Entities" },
  { key: "finding", label: "Findings" },
  { key: "contradiction", label: "Conflicts" },
] as const;

/**
 * Positions come from a seeded layout over the *server's* node list. The seed is
 * the case id, so the same case always lays out identically — non-determinism
 * would destroy the spatial memory an analyst builds between sessions.
 */
function layout(caseId: string, nodes: { id: string; kind: string }[]): CaseGraph["nodes"] {
  const rand = seeded(caseId);
  const byKind: Record<string, number> = {};
  const totals: Record<string, number> = {};
  for (const n of nodes) totals[n.kind] = (totals[n.kind] ?? 0) + 1;

  const RING: Record<string, { radius: number; y: number; jitter: number }> = {
    document: { radius: 13, y: 6, jitter: 3 },
    entity: { radius: 7.5, y: -1, jitter: 2.6 },
    finding: { radius: 18, y: -7, jitter: 3.4 },
    policy: { radius: 20, y: 10, jitter: 2 },
    contradiction: { radius: 10, y: -13, jitter: 2 },
  };

  return nodes.map((n) => {
    const ring = RING[n.kind] ?? RING.entity;
    const index = (byKind[n.kind] = (byKind[n.kind] ?? 0) + 1) - 1;
    const total = Math.max(1, totals[n.kind]);
    const angle = (index / total) * Math.PI * 2 + rand() * 0.25;
    return {
      ...(n as CaseGraph["nodes"][number]),
      position: [
        Math.cos(angle) * ring.radius + (rand() - 0.5) * ring.jitter,
        ring.y + (rand() - 0.5) * ring.jitter * 0.8,
        Math.sin(angle) * ring.radius + (rand() - 0.5) * ring.jitter,
      ] as [number, number, number],
    };
  });
}

export function EvidenceMap() {
  const { caseId, documents } = useCaseData();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [focusKinds, setFocusKinds] = React.useState<Set<string>>(new Set());

  const graphResource = useResource(() => api.caseGraph(caseId), [caseId, documents.length]);

  const graph: CaseGraph | null = React.useMemo(() => {
    if (!graphResource.data) return null;
    return {
      nodes: layout(caseId, graphResource.data.nodes),
      edges: graphResource.data.edges as CaseGraph["edges"],
    };
  }, [graphResource.data, caseId]);

  const toggleKind = (k: string) =>
    setFocusKinds((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const selected = selectedId ? graph?.nodes.find((n) => n.id === selectedId) : null;
  const related = React.useMemo(() => {
    if (!selectedId || !graph) return [];
    const ids = new Set<string>();
    for (const e of graph.edges) {
      if (e.from === selectedId) ids.add(e.to);
      if (e.to === selectedId) ids.add(e.from);
    }
    return graph.nodes.filter((n) => ids.has(n.id));
  }, [selectedId, graph]);

  if (graphResource.error) {
    return (
      <div className="p-3">
        <ErrorState
          title="Could not build the evidence graph"
          description={graphResource.error.message}
          onRetry={graphResource.reload}
        />
      </div>
    );
  }

  if (!graph) {
    return (
      <div className="p-3">
        <SkeletonRows rows={5} height="h-20" />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3" data-cursor="graph">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label-micro">Show</span>
        {KINDS.map((k) => {
          const on = focusKinds.size === 0 || focusKinds.has(k.key);
          const count = graph.nodes.filter((n) => n.kind === k.key).length;
          return (
            <button
              key={k.key}
              type="button"
              onClick={() => toggleKind(k.key)}
              aria-pressed={on}
              className={cn(
                "h-5 rounded-xs border px-1.5 text-2xs transition-colors duration-fast",
                on
                  ? "border-line-strong bg-surface-3 text-ink"
                  : "border-line-subtle bg-transparent text-ink-disabled",
              )}
            >
              {k.label} <span className="font-mono opacity-60">{count}</span>
            </button>
          );
        })}
        <span className="flex-1" />
        <span className="hidden items-center gap-1.5 font-mono text-2xs text-ink-tertiary lg:flex">
          <Kbd>drag</Kbd> orbit
          <Kbd>click</Kbd> select
          <Kbd>Esc</Kbd> clear
        </span>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[1fr_18rem]">
        <SceneWrapper
          label="Case evidence graph"
          minHeight="min-h-[24rem]"
          camera={{ position: [0, 10, 44], fov: 42 }}
          legend={
            <SceneLegend
              items={[
                { color: "hsl(var(--text-primary))", label: "Document" },
                { color: "hsl(var(--text-tertiary))", label: "Entity" },
                { color: "hsl(var(--status-elevated))", label: "Uncertain" },
                { color: "hsl(var(--status-critical))", label: "Contradiction" },
                { color: "hsl(var(--accent))", label: "Selected" },
              ]}
            />
          }
          fallback={
            <GraphFallback graph={graph} selectedId={selectedId} onSelect={setSelectedId} />
          }
        >
          <EvidenceGraphScene
            graph={graph}
            selectedId={selectedId}
            onSelect={setSelectedId}
            focusKinds={focusKinds}
          />
        </SceneWrapper>

        <A11yProxy
          title="Evidence graph nodes"
          items={graph.nodes.map((n) => ({
            id: n.id,
            label: n.label,
            detail: `${n.kind}${n.sublabel ? `, ${n.sublabel}` : ""}`,
          }))}
          onFocusItem={setSelectedId}
        />

        <aside className="surface-e1 min-h-0 overflow-y-auto p-3">
          {selected ? (
            <div className="space-y-3">
              <div>
                <p className="label-micro">{selected.kind}</p>
                <h3 className="mt-1 text-sm font-medium leading-snug text-ink">
                  {selected.label}
                </h3>
                {selected.sublabel && (
                  <p className="mt-0.5 font-mono text-2xs text-ink-tertiary">
                    {selected.sublabel}
                  </p>
                )}
              </div>

              {selected.href && (
                <Link
                  href={selected.href}
                  className="inline-flex items-center gap-1 text-xs text-accent hover:text-accent-hover"
                >
                  Open
                  <ArrowRight className="size-3" />
                </Link>
              )}

              <div className="border-t border-line-subtle pt-3">
                <p className="label-micro mb-1.5">Related · {related.length}</p>
                <ul className="space-y-0.5">
                  {related.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(r.id)}
                        className="w-full truncate rounded-sm px-1.5 py-1 text-left text-xs text-ink-secondary transition-colors hover:bg-surface-3 hover:text-ink"
                      >
                        {r.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="label-micro">Graph</p>
              <p className="text-xs leading-relaxed text-ink-secondary">
                Documents, entities, findings and contradictions, with the
                relationships the pipeline actually extracted between them.
              </p>
              <dl className="space-y-1 pt-1">
                <div className="flex justify-between text-2xs">
                  <dt className="text-ink-tertiary">Nodes</dt>
                  <dd className="font-mono tabular text-ink">{graph.nodes.length}</dd>
                </div>
                <div className="flex justify-between text-2xs">
                  <dt className="text-ink-tertiary">Edges</dt>
                  <dd className="font-mono tabular text-ink">{graph.edges.length}</dd>
                </div>
              </dl>
              <p className="pt-1 text-2xs leading-relaxed text-ink-tertiary">
                Layout is seeded from the case id, so this graph looks the same
                every time you open it.
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
