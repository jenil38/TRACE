"use client";

import * as React from "react";
import {
  ArrowLeftRight,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import type { Contradiction, ContradictionSide } from "@/types";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { field } from "@/components/field/field-store";
import { Textarea } from "@/components/primitives/controls";
import { useToast } from "@/components/primitives/toast";
import { Panel } from "@/components/data/panel";
import { SeverityMark } from "@/components/state/indicators";
import { CitationChip } from "@/components/case/citation-chip";
import { EmptyState } from "@/components/feedback/states";
import { useCaseData } from "@/components/case/case-data";
import { useAction } from "@/hooks/use-resource";

/**
 * Conflict inspector. Both sides carry equal visual weight and their own
 * citation — the product never decides which side is right, it makes the
 * disagreement legible so a human can.
 */
export function ContradictionsView() {
  const { caseId, contradictions, documents, findings, reload, reloadContradictions } =
    useCaseData();
  const { toast } = useToast();
  const can = useCan();

  const detect = useAction(() => api.detectContradictions(caseId), {
    onSuccess: (rows) => {
      toast({
        tone: "info",
        title: "Detection complete",
        description: `${rows?.length ?? 0} contradiction(s) on this case.`,
      });
      reload();
    },
  });

  const open = contradictions.filter((c) => c.status === "OPEN");

  // Opening this view announces the worst unresolved conflict to the field,
  // which links two nodes with a warm filament for a couple of seconds. The
  // severity carries through, so a HIGH conflict is visibly warmer than a LOW
  // one — the environment reflects the case rather than decorating it.
  const worst = open.some((c) => c.severity === "HIGH")
    ? "HIGH"
    : open.some((c) => c.severity === "MEDIUM")
      ? "MEDIUM"
      : open.length
        ? "LOW"
        : null;

  React.useEffect(() => {
    if (worst) field.signal({ kind: "conflict", severity: worst });
  }, [worst]);

  if (contradictions.length === 0) {
    return (
      <div className="p-3">
        <Panel
          eyebrow="Conflicts"
          title="Contradictions"
          actions={
            can("ai:invoke") && (
              <Button
                size="xs"
                variant="secondary"
                disabled={detect.pending}
                onClick={() => detect.run()}
              >
                <RefreshCw />
                Run detection
              </Button>
            )
          }
          flush
        >
          <EmptyState
            icon={ShieldCheck}
            title="No contradictions detected"
            description="The structured, temporal and lexical-polarity detectors all ran and found no conflicting assertions. Detection is rule-based over extracted fields, so a conflict expressed only in paraphrase would not be caught."
            coverage={`across ${documents.length} document(s) and ${findings.length} finding(s)`}
          />
        </Panel>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-3">
      <Panel
        eyebrow="Conflicts"
        title={`Contradictions · ${contradictions.length}`}
        description={
          open.some((c) => c.severity === "HIGH")
            ? "A case cannot reach a decision with an unresolved HIGH-severity contradiction."
            : `${open.length} open, ${contradictions.length - open.length} resolved or dismissed.`
        }
        actions={
          can("ai:invoke") && (
            <Button
              size="xs"
              variant="secondary"
              disabled={detect.pending}
              onClick={() => detect.run()}
            >
              <RefreshCw />
              {detect.pending ? "Detecting…" : "Re-run detection"}
            </Button>
          )
        }
        flush
      >
        <ul className="divide-y divide-line-subtle">
          {contradictions.map((c) => (
            <li key={c.id}>
              <ContradictionCard
                contradiction={c}
                caseId={caseId}
                onResolved={() => {
                  reloadContradictions();
                  reload();
                }}
              />
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

const RESOLUTIONS = [
  { value: "RESOLVED", label: "Resolve", hint: "The conflict has been settled." },
  { value: "EXPECTED", label: "Expected", hint: "Both values are legitimately different." },
  { value: "DISMISSED", label: "Dismiss", hint: "Not a real conflict." },
  { value: "ESCALATED", label: "Escalate", hint: "Needs a supervisor decision." },
] as const;

function ContradictionCard({
  contradiction: c,
  caseId,
  onResolved,
}: {
  contradiction: Contradiction;
  caseId: string;
  onResolved: () => void;
}) {
  const { toast } = useToast();
  const can = useCan();
  const [open, setOpen] = React.useState(false);
  const [choice, setChoice] = React.useState<string>("RESOLVED");
  const [note, setNote] = React.useState("");

  const resolve = useAction(
    () => api.resolveContradiction(c.id, choice, note.trim()),
    {
      onSuccess: () => {
        toast({
          tone: choice === "ESCALATED" ? "warning" : "success",
          title: `Marked ${choice.toLowerCase()}`,
          description: "The resolution and your note are now in the case ledger.",
        });
        setOpen(false);
        setNote("");
        onResolved();
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Could not resolve", description: e.message }),
    },
  );

  const isOpen = c.status === "OPEN";

  return (
    <article
      className={cn(
        "px-3.5 py-3.5",
        isOpen && c.severity === "HIGH" && "border-l-2 border-l-signal-warm",
        isOpen && c.severity === "MEDIUM" && "border-l-2 border-l-signal-caution",
        !isOpen && "opacity-70",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <SeverityMark severity={c.severity} />
        <span className="rounded-xs border border-line bg-surface-3 px-1 font-mono text-[9px] uppercase tracking-[0.06em] text-ink-tertiary">
          {c.kind.replace("_", " ")}
        </span>
        {c.category && (
          <span className="font-mono text-2xs text-ink-tertiary">{c.category}</span>
        )}
        <span className="font-mono text-2xs text-ink-tertiary">
          {c.detectedBy} · {relativeTime(c.detectedAt, new Date())}
        </span>
        {!isOpen && (
          <span className="rounded-xs bg-surface-4 px-1.5 py-0.5 font-mono text-[9px] uppercase text-ink-secondary">
            {c.resolution ?? c.status}
          </span>
        )}
      </div>

      <h3 className="mt-1.5 text-sm font-medium leading-snug text-ink">{c.title}</h3>
      <p className="mt-1 max-w-3xl text-xs leading-relaxed text-ink-secondary">
        {c.description}
      </p>

      {/* Both sides, equal weight, with the conflict drawn between them. The
          hairlines only render at lg — below that the sides stack and a
          horizontal connector would point at nothing. */}
      <div className="relative mt-3 grid gap-2 lg:grid-cols-[1fr_auto_1fr] lg:items-center">
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute left-1/2 top-1/2 hidden h-px w-[calc(50%-1rem)] -translate-x-full -translate-y-1/2 lg:block",
            c.severity === "HIGH" ? "bg-signal-warm/35" : "bg-signal-caution/30",
          )}
        />
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute left-1/2 top-1/2 hidden h-px w-[calc(50%-1rem)] -translate-y-1/2 lg:block",
            c.severity === "HIGH" ? "bg-signal-warm/35" : "bg-signal-caution/30",
          )}
        />
        <SideCard side={c.sides[0]} caseId={caseId} />
        <div className="flex items-center justify-center py-1 lg:py-0">
          <span
            className={cn(
              "flex size-7 items-center justify-center rounded-full border",
              c.severity === "HIGH"
                ? "border-signal-warm/45 bg-signal-warm/10 text-signal-warm shadow-glow-warm"
                : "border-signal-caution/40 bg-signal-caution/10 text-signal-caution",
            )}
          >
            <ArrowLeftRight className="size-3.5" />
          </span>
        </div>
        <SideCard side={c.sides[1]} caseId={caseId} />
      </div>

      {c.resolutionNote && (
        <p className="mt-2.5 rounded-sm border border-line-subtle bg-surface-2 px-2.5 py-2 text-xs leading-relaxed text-ink-secondary">
          <span className="label-micro mr-2">Note</span>
          {c.resolutionNote}
        </p>
      )}

      {isOpen && can("finding:decide") && (
        <div className="mt-3">
          {!open ? (
            <Button size="xs" variant="secondary" onClick={() => setOpen(true)}>
              <CheckCircle2 />
              Resolve with a note
            </Button>
          ) : (
            <form
              className="space-y-2 rounded-sm border border-line-subtle bg-surface-2 p-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim().length >= 3) void resolve.run();
              }}
            >
              <div className="flex flex-wrap gap-1">
                {RESOLUTIONS.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => setChoice(r.value)}
                    aria-pressed={choice === r.value}
                    title={r.hint}
                    className={cn(
                      "h-5 rounded-xs border px-1.5 text-2xs transition-colors",
                      choice === r.value
                        ? "border-accent/40 bg-accent/[0.10] text-accent"
                        : "border-line bg-surface-3 text-ink-tertiary hover:text-ink",
                    )}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <Textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Why is this resolved? The note becomes part of the ledger."
                className="text-xs"
                data-cursor-native="true"
              />
              <div className="flex items-center gap-1.5">
                <Button
                  type="submit"
                  size="xs"
                  variant="primary"
                  disabled={note.trim().length < 3 || resolve.pending}
                >
                  {resolve.pending ? "Saving…" : "Confirm"}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </Button>
                {choice === "ESCALATED" && (
                  <span className="flex items-center gap-1 font-mono text-2xs text-status-elevated">
                    <TriangleAlert className="size-3" />
                    moves the case to review
                  </span>
                )}
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}

function SideCard({ side, caseId }: { side?: ContradictionSide; caseId: string }) {
  if (!side) return <div />;
  return (
    <div className="rounded-sm border border-line-subtle bg-surface-2 p-2.5">
      <p className="label-micro truncate">{side.label}</p>
      <p className="mt-1 font-mono text-md text-ink">{side.value}</p>
      {side.citation?.quote && (
        <p className="mt-1.5 line-clamp-3 border-l-2 border-line pl-2 text-xs italic leading-relaxed text-ink-tertiary">
          “{side.citation.quote}”
        </p>
      )}
      {side.citation && (
        <div className="mt-2">
          <CitationChip citation={side.citation} caseId={caseId} />
        </div>
      )}
    </div>
  );
}
