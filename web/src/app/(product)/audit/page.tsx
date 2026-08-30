"use client";

import * as React from "react";
import Link from "next/link";
import {
  Bot,
  ChevronDown,
  Cpu,
  Filter,
  Lock,
  ScrollText,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { api, type AuditEntryDto } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/primitives/badge";
import { Button } from "@/components/primitives/button";
import { Input, Segmented } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { Panel, SectionHeading } from "@/components/data/panel";
import { PageTransition } from "@/components/motion/primitives";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/feedback/states";
import {
  TraceTimeline,
  type TraceEntry,
} from "@/components/spatial/trace-timeline";
import { useResource } from "@/hooks/use-resource";
import { useDebounced } from "@/hooks";

const PAGE_SIZE = 60;

const ACTOR_ICON = {
  USER: User,
  SYSTEM: Cpu,
  AI: Bot,
} as const;

const ORIGIN_FILTERS = [
  { value: "", label: "All" },
  { value: "CASE", label: "Case ledger" },
  { value: "SECURITY", label: "Security" },
];

export default function AuditPage() {
  const { can } = useAuth();
  const allowed = can("ops:read");

  const [origin, setOrigin] = React.useState("");
  const [actionPrefix, setActionPrefix] = React.useState("");
  const [actor, setActor] = React.useState("");
  const [since, setSince] = React.useState("");
  const [page, setPage] = React.useState(0);

  const debouncedActor = useDebounced(actor, 250);

  const trail = useResource(
    () =>
      api.auditTrail({
        sourceType: origin ? [origin] : undefined,
        action: actionPrefix || undefined,
        actor: debouncedActor || undefined,
        since: since ? new Date(since).toISOString() : undefined,
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      }),
    [origin, actionPrefix, debouncedActor, since, page],
    { enabled: allowed },
  );

  React.useEffect(() => {
    setPage(0);
  }, [origin, actionPrefix, debouncedActor, since]);

  if (!allowed) {
    return (
      <PageTransition className="h-full overflow-y-auto">
        <div className="mx-auto max-w-3xl p-6">
          <Panel flush>
            <EmptyState
              icon={Lock}
              title="Audit trail not available"
              description="Reading the trail requires ops:read. Analysts see the ledger for cases they can access on the case timeline."
              action={
                <Button asChild size="sm" variant="secondary">
                  <Link href="/cases">Back to cases</Link>
                </Button>
              }
            />
          </Panel>
        </div>
      </PageTransition>
    );
  }

  const d = trail.data;
  const filtered = Boolean(origin || actionPrefix || debouncedActor || since);
  const actions = d?.filters.actions ?? [];

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[100rem] space-y-4 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Compliance"
          title="Audit trail"
          description="The case ledger and the security log, merged and tagged by origin. Entries are appended, never edited."
          actions={
            <Segmented
              label="Origin"
              value={origin}
              onChange={setOrigin}
              options={ORIGIN_FILTERS}
            />
          }
        />

        <Panel eyebrow="Filters" title="Narrow the trail" bodyClassName="p-3">
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            <label className="space-y-1">
              <span className="label-micro">Actor</span>
              <Input
                value={actor}
                onChange={(e) => setActor(e.target.value)}
                placeholder="name or id"
              />
            </label>
            <label className="space-y-1">
              <span className="label-micro">Action prefix</span>
              <Input
                mono
                list="audit-actions"
                value={actionPrefix}
                onChange={(e) => setActionPrefix(e.target.value)}
                placeholder="DOCUMENT."
              />
              <datalist id="audit-actions">
                {actions.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </label>
            <label className="space-y-1">
              <span className="label-micro">Since</span>
              <Input
                type="datetime-local"
                value={since}
                onChange={(e) => setSince(e.target.value)}
              />
            </label>
            <div className="flex items-end">
              <Button
                size="sm"
                variant="ghost"
                disabled={!filtered}
                onClick={() => {
                  setOrigin("");
                  setActionPrefix("");
                  setActor("");
                  setSince("");
                }}
              >
                <X />
                Clear filters
              </Button>
            </div>
          </div>
        </Panel>

        {trail.error ? (
          <ErrorState
            title="Could not load the trail"
            description={trail.error.message}
            onRetry={trail.reload}
          />
        ) : trail.initial ? (
          <SkeletonRows rows={10} height="h-12" />
        ) : (d?.entries ?? []).length === 0 ? (
          <Panel flush>
            <EmptyState
              icon={filtered ? Filter : ScrollText}
              title={filtered ? "No entry matches these filters" : "The trail is empty"}
              description={
                filtered
                  ? "The trail itself is not empty — these filters exclude everything in it."
                  : "Entries appear as soon as anything happens: a login, an upload, a finding decision, a review."
              }
              action={
                filtered ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setOrigin("");
                      setActionPrefix("");
                      setActor("");
                      setSince("");
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          </Panel>
        ) : (
          <Panel
            eyebrow={`${d!.total} entries matched`}
            title={`Showing ${d!.entries.length}`}
            description={d!.integrity}
            flush
          >
            <div className="px-3.5 py-2">
              <TraceTimeline entries={d!.entries.map(toTraceEntry)} />
            </div>

            {d!.total > PAGE_SIZE && (
              <div className="flex items-center justify-between gap-3 border-t border-line-subtle px-3.5 py-2.5">
                <span className="font-mono text-2xs text-ink-tertiary">
                  {page * PAGE_SIZE + 1}–{page * PAGE_SIZE + d!.entries.length} of{" "}
                  {d!.total}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={(page + 1) * PAGE_SIZE >= d!.total}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </Panel>
        )}
      </div>
    </PageTransition>
  );
}

/**
 * Projects an audit entry onto the timeline's shape.
 *
 * Tone is semantic: a security-origin entry and a contradiction are not the
 * same kind of fact, and colouring them identically would waste the one
 * pre-attentive channel the spine has. Everything else stays neutral so the
 * exceptions actually stand out.
 */
function toTraceEntry(entry: AuditEntryDto): TraceEntry {
  const tone: TraceEntry["tone"] =
    entry.action.startsWith("CONTRADICTION") || entry.action.includes("FAILED")
      ? "warm"
      : entry.action.startsWith("REVIEW") || entry.action.startsWith("CASE.DECID")
        ? "accent"
        : entry.origin === "SECURITY"
          ? "stable"
          : "neutral";

  return {
    id: `${entry.origin}-${entry.id}`,
    at: entry.at,
    tone,
    title: <span className="font-mono">{entry.action}</span>,
    actor: (
      <>
        {entry.actorLabel ?? "System"}
        {entry.caseNumber ? ` · ${entry.caseNumber}` : ""}
      </>
    ),
    detail: entry.summary,
    children: <AuditRowExtras entry={entry} />,
  };
}

/**
 * The parts of an entry the timeline does not own: origin, case link, and the
 * before/after disclosure. Kept collapsed by default — a diff is the thing you
 * open when a row looks wrong, not something to scan past on every entry.
 */
function AuditRowExtras({ entry }: { entry: AuditEntryDto }) {
  const [open, setOpen] = React.useState(false);
  const Icon = ACTOR_ICON[entry.actorType ?? "SYSTEM"] ?? Cpu;
  const hasDiff = Boolean(entry.before || entry.after);

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
      <Tooltip content={`${entry.actorType ?? "SYSTEM"} actor`}>
        <span
          className={cn(
            "flex size-4 items-center justify-center rounded-xs border",
            entry.actorType === "AI"
              ? "border-accent/35 bg-accent/10 text-accent"
              : "border-line bg-surface-3 text-ink-tertiary",
          )}
        >
          <Icon className="size-2.5" />
        </span>
      </Tooltip>

      <Badge tone={entry.origin === "SECURITY" ? "info" : "outline"}>
        {entry.origin === "SECURITY" ? <ShieldCheck className="size-2.5" /> : null}
        {entry.origin.toLowerCase()}
      </Badge>

      {entry.caseNumber && (
        <Link
          href={`/cases/${entry.caseId}`}
          className="font-mono text-2xs text-ink-tertiary transition-colors hover:text-accent"
        >
          {entry.caseNumber}
        </Link>
      )}

      <Tooltip content={formatDateTime(entry.at)}>
        <span className="font-mono text-2xs text-ink-tertiary">
          {relativeTime(entry.at, new Date())}
        </span>
      </Tooltip>

      {hasDiff && (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="inline-flex items-center gap-1 font-mono text-2xs text-ink-tertiary transition-colors hover:text-ink"
          >
            <ChevronDown
              className={cn("size-3 transition-transform", open && "rotate-180")}
            />
            {open ? "hide" : "show"} change
          </button>
          {open && (
            <div className="mt-1.5 grid w-full gap-2 sm:grid-cols-2">
              <DiffBlock label="Before" data={entry.before} />
              <DiffBlock label="After" data={entry.after} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DiffBlock({
  label,
  data,
}: {
  label: string;
  data: Record<string, unknown> | null;
}) {
  return (
    <div className="rounded-sm border border-line-subtle bg-surface-2 p-2">
      <p className="label-micro mb-1">{label}</p>
      {data === null ? (
        <p className="font-mono text-2xs text-ink-disabled">
          not recorded for this action
        </p>
      ) : (
        <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-2xs leading-relaxed text-ink-secondary">
          {JSON.stringify(data, null, 2)}
        </pre>
      )}
    </div>
  );
}
