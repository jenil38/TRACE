"use client";

import * as React from "react";
import { Check, ChevronDown, FileStack, Filter, Quote, X } from "lucide-react";
import type { Finding } from "@/types";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDateTime, relativeTime } from "@/lib/format";
import { cn, groupBy } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Segmented } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { useToast } from "@/components/primitives/toast";
import { Panel } from "@/components/data/panel";
import { ConfidenceBar, FindingStatusMark } from "@/components/state/indicators";
import { CitationChip } from "@/components/case/citation-chip";
import { EmptyState } from "@/components/feedback/states";
import { useCaseData } from "@/components/case/case-data";
import { useAction } from "@/hooks/use-resource";

type FilterKey = "all" | "pending" | "uncertain" | "accepted";

export function FindingsView() {
  const { caseId, findings, documents, reload, reloadFindings } = useCaseData();
  const [filter, setFilter] = React.useState<FilterKey>("all");
  const { toast } = useToast();
  const can = useCan();

  const filtered = React.useMemo(() => {
    switch (filter) {
      case "pending":
        return findings.filter((f) => f.status === "PROPOSED");
      case "uncertain":
        return findings.filter((f) => f.confidence < 0.7 || f.status === "DISPUTED");
      case "accepted":
        return findings.filter((f) => f.status === "ACCEPTED");
      default:
        return findings;
    }
  }, [findings, filter]);

  const grouped = React.useMemo(
    () => groupBy(filtered, (f) => f.category.split(".")[0]),
    [filtered],
  );

  const pending = findings.filter((f) => f.status === "PROPOSED");
  const bulkTargets = pending.filter((f) => f.confidence >= 0.92);

  const bulkAccept = useAction(
    async () => {
      for (const f of bulkTargets) await api.acceptFinding(f.id, "Bulk accepted above τ_auto");
      return bulkTargets.length;
    },
    {
      onSuccess: (count) => {
        toast({
          tone: "success",
          title: `${count ?? 0} findings accepted`,
          description: "Each acceptance wrote a FINDING.ACCEPTED event with your identity.",
        });
        reload();
      },
    },
  );

  const processing = documents.filter(
    (d) => !["READY", "FAILED"].includes(d.status),
  ).length;

  return (
    <div className="space-y-3 p-3">
      <Panel
        eyebrow="Model output"
        title={`AI findings · ${findings.length}`}
        description="Every finding carries a confidence and at least one citation. Nothing here is case state until it is accepted."
        actions={
          <div className="flex items-center gap-2">
            <Segmented
              label="Filter findings"
              size="xs"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All" },
                { value: "pending", label: "Pending" },
                { value: "uncertain", label: "Uncertain" },
                { value: "accepted", label: "Accepted" },
              ]}
            />
            {bulkTargets.length > 0 && can("finding:decide") && (
              <Button
                size="xs"
                variant="secondary"
                disabled={bulkAccept.pending}
                onClick={() => bulkAccept.run()}
              >
                <Check />
                Accept {bulkTargets.length} above 0.92
              </Button>
            )}
          </div>
        }
        flush
      >
        {filtered.length === 0 ? (
          <EmptyState
            icon={filter === "all" ? FileStack : Filter}
            title={filter === "all" ? "Analysis pending" : "No findings match this filter"}
            description={
              filter === "all"
                ? processing > 0
                  ? `${processing} document(s) are still being processed. Findings appear once indexing completes.`
                  : "Upload evidence to this case and the extractor will propose findings."
                : `No findings are currently ${filter}.`
            }
            coverage={
              filter === "all"
                ? undefined
                : `${findings.length} findings across ${Object.keys(grouped).length || 1} categories`
            }
            action={
              filter !== "all" ? (
                <Button size="sm" variant="secondary" onClick={() => setFilter("all")}>
                  Show all findings
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="divide-y divide-line-subtle">
            {Object.entries(grouped).map(([group, items]) => (
              <section key={group}>
                <h3 className="label-micro bg-surface-1/60 px-3.5 py-1.5">
                  {group} · {items.length}
                </h3>
                <ul className="divide-y divide-line-subtle">
                  {items.map((f) => (
                    <li key={f.id}>
                      <FindingCard
                        finding={f}
                        caseId={caseId}
                        onDecided={() => {
                          reloadFindings();
                          reload();
                        }}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

function FindingCard({
  finding: f,
  caseId,
  onDecided,
}: {
  finding: Finding;
  caseId: string;
  onDecided: () => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const { toast } = useToast();
  const can = useCan();
  const decided = f.status === "ACCEPTED" || f.status === "REJECTED";

  const accept = useAction(() => api.acceptFinding(f.id), {
    onSuccess: () => {
      toast({ tone: "success", title: "Finding accepted", description: f.label });
      onDecided();
    },
    onError: (e) => toast({ tone: "warning", title: "Could not accept", description: e.message }),
  });
  const reject = useAction(() => api.rejectFinding(f.id), {
    onSuccess: () => {
      toast({ tone: "info", title: "Finding rejected", description: f.label });
      onDecided();
    },
    onError: (e) => toast({ tone: "warning", title: "Could not reject", description: e.message }),
  });

  return (
    <article
      className={cn(
        "px-3.5 py-3 transition-colors duration-fast hover:bg-surface-2/50",
        f.status === "DISPUTED" && "border-l-2 border-l-status-high",
        f.confidence < 0.7 && "border-l-2 border-l-status-critical",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <FindingStatusMark status={f.status} />
            {f.autoAccepted && (
              <Tooltip content="Auto-accepted: confidence at or above τ_auto (0.92). Logged with actorType = SYSTEM.">
                <span className="rounded-xs border border-line bg-surface-3 px-1 font-mono text-[9px] uppercase text-ink-tertiary">
                  auto
                </span>
              </Tooltip>
            )}
            <span className="font-mono text-2xs text-ink-tertiary">{f.category}</span>
          </div>

          <h4 className="mt-1 text-sm leading-snug text-ink">{f.label}</h4>

          {expanded && f.detail && (
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">{f.detail}</p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="flex items-center gap-1 font-mono text-2xs text-ink-tertiary">
              <Quote className="size-2.5" />
              {f.citations.length}
            </span>
            {f.citations.map((c, i) => (
              <CitationChip key={c.id} citation={c} caseId={caseId} index={i + 1} />
            ))}
          </div>

          {expanded && (
            <dl className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 border-t border-line-subtle pt-2.5">
              {[
                ["Model", f.modelId],
                ["Prompt", f.promptVersion],
                ["Proposed", relativeTime(f.createdAt, new Date())],
                ...(f.decidedAt
                  ? ([
                      [
                        "Decided",
                        `${f.decidedBy?.name ?? "System"} · ${formatDateTime(f.decidedAt)}`,
                      ],
                    ] as [string, string][])
                  : []),
              ].map(([k, v]) => (
                <div key={k} className="flex items-baseline gap-1.5">
                  <dt className="text-2xs text-ink-tertiary">{k}</dt>
                  <dd className="font-mono text-2xs text-ink-secondary">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        <div className="flex w-32 shrink-0 flex-col items-end gap-2">
          <ConfidenceBar value={f.confidence} showLabel={false} className="w-full" />
          <span
            className={cn(
              "font-mono text-xs tabular",
              f.confidence >= 0.92
                ? "text-status-stable"
                : f.confidence >= 0.7
                  ? "text-status-elevated"
                  : "text-status-critical",
            )}
          >
            {f.confidence.toFixed(2)}
          </span>

          {!decided && can("finding:decide") && (
            <div className="flex items-center gap-1">
              <Tooltip content="Accept (A)">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Accept ${f.label}`}
                  disabled={accept.pending}
                  onClick={() => accept.run()}
                >
                  <Check className="text-status-stable" />
                </Button>
              </Tooltip>
              <Tooltip content="Reject (X)">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Reject ${f.label}`}
                  disabled={reject.pending}
                  onClick={() => reject.run()}
                >
                  <X className="text-ink-tertiary" />
                </Button>
              </Tooltip>
            </div>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 font-mono text-2xs text-ink-tertiary transition-colors hover:text-ink"
          >
            {expanded ? "less" : "provenance"}
            <ChevronDown
              className={cn("size-3 transition-transform", expanded && "rotate-180")}
            />
          </button>
        </div>
      </div>
    </article>
  );
}
