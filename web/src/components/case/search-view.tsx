"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Search, SearchX } from "lucide-react";
import type { RetrievalChunk } from "@/types";
import { api, type SearchResponseDto } from "@/lib/api";
import { seeded } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Input, Segmented } from "@/components/primitives/controls";
import { Panel } from "@/components/data/panel";
import { EmptyState, ErrorState } from "@/components/feedback/states";
import { SceneLegend, SceneWrapper } from "@/components/three/scene-wrapper";
import { RetrievalSpaceScene } from "@/components/three/lazy";
import { useCaseData } from "@/components/case/case-data";
import { useAction } from "@/hooks/use-resource";

const PRESETS = [
  "notification window",
  "odometer reading",
  "recovery and storage",
  "total loss settlement",
];

/**
 * Retrieval space over the real index.
 *
 * The value of this view is that it shows *what was excluded* as well as what
 * was retrieved - a ranked list alone hides the threshold decision that produced
 * it, and that decision is what makes the copilot's refusals trustworthy.
 */
export function SearchView() {
  const { caseId, documents } = useCaseData();
  const [query, setQuery] = React.useState("notification window");
  const [mode, setMode] = React.useState<"hybrid" | "semantic" | "lexical">("hybrid");
  const [scope, setScope] = React.useState<"all" | "policy">("all");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [response, setResponse] = React.useState<SearchResponseDto | null>(null);

  const run = useAction(
    (q: string) =>
      api.search({
        query: q,
        caseId,
        mode,
        topK: 12,
        policyOnly: scope === "policy",
        // Ask for everything so the excluded population is visible, then the
        // client renders the threshold split.
        threshold: 0,
      }),
    { onSuccess: (r) => setResponse(r ?? null) },
  );

  const search = React.useCallback(
    (q: string) => {
      const text = q.trim();
      if (!text) return;
      setSelectedId(null);
      void run.run(text);
    },
    [run],
  );

  // Run once on mount and whenever mode/scope changes.
  const firstRun = React.useRef(true);
  React.useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      if (documents.some((d) => d.status === "READY")) search(query);
      return;
    }
    if (response) search(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, scope]);

  const threshold = response?.threshold ?? 0.25;
  const above = (response?.results ?? []).filter((r) => r.score >= threshold);
  const below = (response?.results ?? []).filter((r) => r.score < threshold);

  /** Project hits into the retrieval-space scene: distance encodes 1 - score. */
  const chunks: RetrievalChunk[] = React.useMemo(() => {
    if (!response) return [];
    const rand = seeded(response.query || "seed");
    return response.results.map((r, i) => {
      const angle = (i / Math.max(1, response.results.length)) * Math.PI * 2;
      const radius = (1 - Math.min(1, r.score)) * 26 + 3;
      return {
        id: r.chunkId,
        documentId: r.documentId,
        documentName: r.documentName,
        page: r.page ?? 1,
        sectionPath: r.sectionPath,
        content: r.content,
        tokens: Math.max(40, Math.round(r.content.length / 4)),
        relevance: r.score,
        projection: [
          Math.cos(angle) * radius + (rand() - 0.5) * 3,
          (r.score - 0.5) * 12,
          Math.sin(angle) * radius + (rand() - 0.5) * 3,
        ] as [number, number, number],
        retrieved: r.score >= threshold,
      };
    });
  }, [response, threshold]);

  const selected = chunks.find((c) => c.id === selectedId) ?? null;
  const noIndex = !documents.some((d) => d.status === "READY");

  return (
    <div className="space-y-3 p-3">
      <Panel
        eyebrow="Retrieval"
        title="Semantic search"
        description="Hybrid retrieval: dense embeddings and BM25-style lexical scoring, fused by reciprocal rank, then reranked. The threshold decides what an answer may be built from."
      >
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            search(query);
          }}
        >
          <div className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-tertiary" />
            <label htmlFor="case-search" className="sr-only">
              Search this case
            </label>
            <Input
              id="case-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search across this case's indexed evidence…"
              className="pl-8"
              data-cursor-native="true"
            />
          </div>
          <Segmented
            label="Retrieval mode"
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { value: "hybrid", label: "Hybrid" },
              { value: "semantic", label: "Dense" },
              { value: "lexical", label: "Lexical" },
            ]}
          />
          <Segmented
            label="Scope"
            size="sm"
            value={scope}
            onChange={setScope}
            options={[
              { value: "all", label: "All evidence" },
              { value: "policy", label: "Policy only" },
            ]}
          />
          <Button type="submit" size="sm" variant="primary" disabled={run.pending}>
            {run.pending ? "Searching…" : "Search"}
          </Button>
        </form>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="label-micro">Try</span>
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setQuery(p);
                search(p);
              }}
              className="h-5 rounded-xs border border-line bg-surface-3 px-1.5 text-2xs text-ink-secondary transition-colors hover:border-line-strong hover:text-ink"
            >
              {p}
            </button>
          ))}
        </div>

        {response && (
          <p className="mt-2.5 border-t border-line-subtle pt-2.5 font-mono text-2xs text-ink-tertiary">
            {response.candidateCount} chunks searched · {above.length} above the{" "}
            {threshold.toFixed(2)} threshold · {response.durationMs} ms ·{" "}
            {response.embeddingModel}
          </p>
        )}
      </Panel>

      {run.error ? (
        <ErrorState
          title="Search failed"
          description={run.error.message}
          onRetry={() => search(query)}
        />
      ) : noIndex ? (
        <Panel flush>
          <EmptyState
            icon={SearchX}
            title="Nothing indexed yet"
            description="Upload and process at least one document before searching."
          />
        </Panel>
      ) : above.length === 0 && response ? (
        <Panel flush>
          <EmptyState
            icon={SearchX}
            title="Nothing above the relevance threshold"
            description={`No chunk scored at or above ${threshold.toFixed(2)}. The copilot would decline to answer from this rather than inventing one.`}
            coverage={`${response.candidateCount} chunks searched · best score ${
              response.results[0]?.score.toFixed(3) ?? "0.000"
            }`}
          />
        </Panel>
      ) : (
        <div className="grid gap-3 xl:grid-cols-[1fr_22rem]">
          <Panel
            eyebrow="Embedding space"
            title="Retrieval neighbourhood"
            description={`${above.length} retrieved · ${below.length} below threshold`}
            flush
            bodyClassName="p-2.5"
          >
            <SceneWrapper
              label="Semantic retrieval space"
              minHeight="min-h-[22rem]"
              camera={{ position: [0, 12, 52], fov: 42 }}
              legend={
                <SceneLegend
                  items={[
                    { color: "hsl(var(--accent))", label: "Retrieved" },
                    { color: "hsl(var(--text-tertiary))", label: "Below threshold" },
                  ]}
                />
              }
              fallback={
                <ResultList
                  results={above}
                  excluded={below.length}
                  threshold={threshold}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
              }
            >
              <RetrievalSpaceScene
                chunks={chunks}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
            </SceneWrapper>
          </Panel>

          <Panel
            eyebrow="Ranked"
            title={selected ? "Selected chunk" : "Results"}
            flush
            bodyClassName="p-2.5"
          >
            {selected ? (
              <div className="space-y-2">
                <p className="font-mono text-2xs text-ink-tertiary">
                  {selected.documentName} · p.{selected.page}
                </p>
                {selected.sectionPath && (
                  <p className="font-mono text-2xs text-accent">{selected.sectionPath}</p>
                )}
                <p className="max-h-56 overflow-y-auto text-xs leading-relaxed text-ink-secondary">
                  {selected.content}
                </p>
                <dl className="grid grid-cols-2 gap-2 border-t border-line-subtle pt-2">
                  <div>
                    <dt className="label-micro">Score</dt>
                    <dd className="font-mono text-sm tabular text-accent">
                      {selected.relevance.toFixed(3)}
                    </dd>
                  </div>
                  <div>
                    <dt className="label-micro">Tokens</dt>
                    <dd className="font-mono text-sm tabular text-ink">{selected.tokens}</dd>
                  </div>
                </dl>
                <Button asChild size="xs" variant="secondary" className="w-full">
                  <Link
                    href={`/cases/${caseId}/documents?doc=${selected.documentId}&page=${selected.page}&chunk=${selected.id}`}
                  >
                    Open source page
                    <ArrowRight />
                  </Link>
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  className="w-full"
                  onClick={() => setSelectedId(null)}
                >
                  Back to results
                </Button>
              </div>
            ) : (
              <ResultList
                results={above}
                excluded={below.length}
                threshold={threshold}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}

function ResultList({
  results,
  excluded,
  threshold,
  selectedId,
  onSelect,
}: {
  results: SearchResponseDto["results"];
  excluded: number;
  threshold: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  return (
    <div className="h-full min-h-0 space-y-2 overflow-auto pr-1">
      {results.map((r) => (
        <button
          key={r.chunkId}
          type="button"
          onClick={() => onSelect(r.chunkId === selectedId ? null : r.chunkId)}
          className={cn(
            "block w-full rounded-sm border p-2.5 text-left transition-colors duration-fast",
            selectedId === r.chunkId
              ? "border-accent/40 bg-accent/[0.07]"
              : "border-line-subtle bg-surface-2 hover:border-line hover:bg-surface-3",
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-2xs text-ink-tertiary">
              #{r.rank} {r.documentName} · p.{r.page ?? 1}
              {r.sectionPath && ` · ${r.sectionPath}`}
            </span>
            <span className="shrink-0 font-mono text-2xs tabular text-accent">
              {r.score.toFixed(3)}
            </span>
          </div>
          <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-ink-secondary">
            {r.content}
          </p>
          <div className="mt-2 h-0.5 w-full overflow-hidden rounded-full bg-surface-3">
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${Math.min(100, r.score * 100)}%` }}
            />
          </div>
          <p className="mt-1 flex gap-2 font-mono text-[9px] text-ink-tertiary">
            <span>dense {r.dense.toFixed(3)}</span>
            <span>lexical {r.lexical.toFixed(2)}</span>
          </p>
        </button>
      ))}
      <p className="pt-1 font-mono text-2xs text-ink-tertiary">
        {excluded} chunk{excluded === 1 ? "" : "s"} scored below the{" "}
        {threshold.toFixed(2)} threshold and would be excluded from any answer.
      </p>
    </div>
  );
}
