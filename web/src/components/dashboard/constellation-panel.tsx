"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Link2, RotateCcw } from "lucide-react";
import type { CaseSummary, ConstellationLink, ConstellationNode } from "@/types";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/primitives/button";
import { Panel } from "@/components/data/panel";
import { RiskPill, StatePill } from "@/components/state/indicators";
import { A11yProxy, SceneLegend, SceneWrapper } from "@/components/three/scene-wrapper";
import { ConstellationFallback } from "@/components/three/fallbacks";
import { CaseConstellationScene } from "@/components/three/lazy";
import { EmptyState } from "@/components/feedback/states";
import { Boxes } from "lucide-react";

/**
 * Command Center centrepiece, now built from live cases.
 *   X = age since opened   Y = risk score   Z = aggregate AI confidence
 *   size = document count  colour = risk band  edges = shared entities
 *
 * The 3D scene and the 2D table share one selection state, so switching view
 * mode never loses the user's place.
 */
export function ConstellationPanel({ cases }: { cases: CaseSummary[] }) {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const { nodes, links } = React.useMemo(() => {
    const now = Date.now();
    const nodes: ConstellationNode[] = cases.map((c) => {
      const ageDays = c.openedAt
        ? Math.max(0, Math.round((now - new Date(c.openedAt).getTime()) / 86_400_000))
        : 0;
      const risk = c.riskScore ?? 0;
      const confidence = c.confidence ?? 0.5;
      return {
        id: c.id,
        caseNumber: c.caseNumber,
        title: c.title,
        position: [
          (Math.min(ageDays, 60) / 60) * 44 - 22,
          (risk / 100) * 28 - 14,
          ((confidence - 0.4) / 0.6) * 32 - 16,
        ],
        riskScore: risk,
        riskBand: c.riskBand ?? "LOW",
        confidence,
        documents: c.counts.documents ?? 0,
        state: c.state,
        requiresReview: c.state === "IN_REVIEW" || c.escalationReasons.length > 0,
        ageDays,
      };
    });

    const seen = new Set<string>();
    const links: ConstellationLink[] = [];
    const known = new Set(cases.map((c) => c.id));
    for (const c of cases) {
      for (const other of c.linkedCaseIds) {
        if (!known.has(other)) continue;
        const key = [c.id, other].sort().join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({
          id: `L-${key}`,
          from: c.id,
          to: other,
          sharedEntity: "shared entity",
          strength: 0.7,
        });
      }
    }
    return { nodes, links };
  }, [cases]);

  const selected = selectedId ? nodes.find((n) => n.id === selectedId) : null;
  const selectedCase = selectedId ? cases.find((c) => c.id === selectedId) : null;

  const linkedTo = React.useMemo(
    () =>
      selectedId
        ? links
            .filter((l) => l.from === selectedId || l.to === selectedId)
            .map((l) => (l.from === selectedId ? l.to : l.from))
        : [],
    [links, selectedId],
  );

  if (cases.length === 0) {
    return (
      <Panel eyebrow="Portfolio" title="Case intelligence constellation" flush>
        <EmptyState
          icon={Boxes}
          title="No cases yet"
          description="Create a case and upload evidence — the constellation plots every case by age, risk and confidence."
          action={
            <Button asChild size="sm" variant="primary">
              <Link href="/cases">Create a case</Link>
            </Button>
          }
        />
      </Panel>
    );
  }

  return (
    <Panel
      eyebrow="Portfolio"
      title="Case intelligence constellation"
      description="Position encodes age, risk and AI confidence. Edges are entities shared between cases."
      actions={
        selectedId && (
          <Button size="xs" variant="ghost" onClick={() => setSelectedId(null)}>
            <RotateCcw />
            Reset view
          </Button>
        )
      }
      flush
      className="min-h-[30rem]"
      bodyClassName="flex min-h-0 flex-col lg:flex-row"
    >
      <div className="min-h-[22rem] flex-1 p-2.5" data-cursor="graph">
        <SceneWrapper
          label="Case intelligence constellation"
          minHeight="min-h-[20rem]"
          camera={{ position: [4, 16, 48], fov: 42 }}
          legend={
            <SceneLegend
              items={[
                { color: "hsl(var(--status-critical))", label: "Critical" },
                { color: "hsl(var(--status-high))", label: "High" },
                { color: "hsl(var(--status-elevated))", label: "Elevated" },
                { color: "hsl(var(--status-guarded))", label: "Guarded" },
                { color: "hsl(var(--status-stable))", label: "Low" },
                { color: "hsl(var(--accent))", label: "Shared entity" },
              ]}
            />
          }
          fallback={
            <ConstellationFallback
              nodes={nodes}
              links={links}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          }
        >
          <CaseConstellationScene
            nodes={nodes}
            links={links}
            selectedId={selectedId}
            onSelect={setSelectedId}
          />
        </SceneWrapper>

        <A11yProxy
          title="Cases in the constellation"
          items={nodes.map((n) => ({
            id: n.id,
            label: `${n.caseNumber} ${n.title}`,
            detail: `risk ${n.riskScore}, ${n.ageDays} days old, confidence ${n.confidence.toFixed(2)}, ${n.documents} documents`,
          }))}
          onFocusItem={setSelectedId}
        />

        <dl className="mt-2 grid grid-cols-3 gap-2 border-t border-line-subtle pt-2">
          {[
            ["X axis", "Age since opened"],
            ["Y axis", "Composite risk"],
            ["Z axis", "AI confidence"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="label-micro">{k}</dt>
              <dd className="text-xs text-ink-secondary">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <aside className="w-full shrink-0 border-t border-line-subtle p-3.5 lg:w-72 lg:border-l lg:border-t-0">
        {selected && selectedCase ? (
          <div className="space-y-3">
            <div>
              <p className="font-mono text-xs text-ink-tertiary">{selected.caseNumber}</p>
              <h3 className="mt-0.5 text-sm font-medium leading-snug text-ink">
                {selected.title}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <RiskPill band={selected.riskBand} score={selected.riskScore} />
              <StatePill state={selected.state} />
            </div>

            <dl className="space-y-1.5 border-t border-line-subtle pt-3">
              {[
                ["Claim value", formatMoney(selectedCase.claimValue, selectedCase.currency)],
                ["Confidence", selected.confidence.toFixed(2)],
                ["Documents", String(selected.documents)],
                ["Chunks", String(selectedCase.counts.chunks ?? 0)],
                ["Entities", String(selectedCase.counts.entities ?? 0)],
                ["Age", `${selected.ageDays} days`],
                ["Assignee", selectedCase.assignee?.name ?? "Unassigned"],
              ].map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-2">
                  <dt className="text-xs text-ink-tertiary">{k}</dt>
                  <dd className="font-mono text-xs tabular text-ink">{v}</dd>
                </div>
              ))}
            </dl>

            {linkedTo.length > 0 && (
              <div className="border-t border-line-subtle pt-3">
                <p className="label-micro mb-1.5 flex items-center gap-1.5">
                  <Link2 className="size-3 text-accent" />
                  Shared entity links
                </p>
                <ul className="space-y-1">
                  {linkedTo.map((id) => {
                    const c = cases.find((x) => x.id === id);
                    if (!c) return null;
                    return (
                      <li key={id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(id)}
                          className="w-full truncate rounded-sm px-1.5 py-1 text-left font-mono text-2xs text-ink-secondary transition-colors hover:bg-surface-3 hover:text-ink"
                        >
                          {c.caseNumber} · {c.title}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <Button asChild size="sm" variant="primary" className="w-full">
              <Link href={`/cases/${selected.id}`}>
                Open case
                <ArrowRight />
              </Link>
            </Button>
          </div>
        ) : (
          <div className="flex h-full flex-col justify-center gap-2 text-center lg:text-left">
            <p className="label-micro">Inspector</p>
            <p className="text-xs leading-relaxed text-ink-secondary">
              Select a case in the constellation or the list to inspect its risk,
              confidence and cross-case entity links.
            </p>
            <p className="font-mono text-2xs text-ink-tertiary">
              {nodes.length} cases · {links.length} shared-entity link
              {links.length === 1 ? "" : "s"}
            </p>
          </div>
        )}
      </aside>
    </Panel>
  );
}
