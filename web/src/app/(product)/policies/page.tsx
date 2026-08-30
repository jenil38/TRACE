"use client";

import * as React from "react";
import Link from "next/link";
import {
  BookMarked,
  FileUp,
  Scale,
  Search,
  Upload,
} from "lucide-react";
import {
  api,
  type PolicyClauseDto,
  type PolicyComparisonDto,
  type PolicyDto,
  type PolicySearchDto,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/primitives/badge";
import { Button } from "@/components/primitives/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/primitives/dialog";
import { Field, Input } from "@/components/primitives/controls";
import { useToast } from "@/components/primitives/toast";
import { Panel, SectionHeading } from "@/components/data/panel";
import { PageTransition } from "@/components/motion/primitives";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/feedback/states";
import { useAction, useResource } from "@/hooks/use-resource";

export default function PoliciesPage() {
  const { can } = useAuth();
  const policies = useResource(() => api.listPolicies(), []);
  const cases = useResource(() => api.listCases(), []);

  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<PolicySearchDto | null>(null);
  const [comparison, setComparison] = React.useState<PolicyComparisonDto | null>(null);
  const [compareCaseId, setCompareCaseId] = React.useState("");

  const search = useAction(() => api.searchPolicies(query.trim()), {
    onSuccess: setResults,
  });
  const compare = useAction(() => api.comparePolicy(compareCaseId), {
    onSuccess: setComparison,
  });

  const rows = policies.data ?? [];
  const active = rows.filter((p) => p.isActive);
  const superseded = rows.filter((p) => !p.isActive);

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[90rem] space-y-4 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Knowledge base"
          title="Policy library"
          description="Policy documents run through the same ingestion pipeline as case evidence — extraction, OCR, chunking, embedding — so a clause is retrievable in exactly the same way a claim form is."
          actions={
            can("org:manage_settings") ? (
              <UploadPolicyDialog onUploaded={policies.reload} />
            ) : undefined
          }
        />

        {/* ------------------------------------------------------ search -- */}

        <Panel
          eyebrow="Retrieval"
          title="Search the library"
          description="Scoped to policy documents only, so a claim form can never be returned as if it were a rule."
        >
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (query.trim()) search.run();
            }}
          >
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="how long does a claimant have to notify a loss?"
              aria-label="Policy search"
            />
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={query.trim().length === 0 || search.pending}
            >
              <Search />
              Search
            </Button>
          </form>

          {search.error && (
            <p className="mt-2 text-xs text-status-critical">{search.error.message}</p>
          )}

          {results && (
            <div className="mt-3 space-y-2">
              <p className="font-mono text-2xs text-ink-tertiary">
                {results.results.length} of {formatNumber(results.candidateCount)}{" "}
                candidates above threshold
                {results.threshold !== undefined && ` ${results.threshold.toFixed(2)}`}
                {results.durationMs !== undefined && ` · ${results.durationMs} ms`}
                {results.normalisedQuery && results.normalisedQuery !== results.query && (
                  <> · searched for “{results.normalisedQuery}”</>
                )}
              </p>
              {results.note && (
                <p className="text-xs text-ink-tertiary">{results.note}</p>
              )}
              {results.results.length === 0 ? (
                <p className="rounded-sm border border-dashed border-line px-3 py-3 text-xs text-ink-tertiary">
                  Nothing in the library scored above the retrieval threshold. That is
                  a refusal to guess, not an empty library — {rows.length} policy
                  document{rows.length === 1 ? " is" : "s are"} indexed.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {results.results.map((c) => (
                    <li key={c.chunkId}>
                      <ClauseCard clause={c} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Panel>

        {/* ------------------------------------------------- comparison --- */}

        <Panel
          eyebrow="Applied"
          title="Compare a case against policy"
          description="Every open contradiction and evidence gap on the case is used as a probe into the library, so the rules that bear on the dispute surface without anyone searching for them."
        >
          <div className="flex flex-wrap gap-2">
            <select
              value={compareCaseId}
              onChange={(e) => {
                setCompareCaseId(e.target.value);
                setComparison(null);
              }}
              aria-label="Case to compare"
              className="h-8 min-w-[16rem] flex-1 rounded-sm border border-line bg-surface-2 px-2 text-sm text-ink"
            >
              <option value="">Select a case…</option>
              {(cases.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.caseNumber} — {c.title}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="secondary"
              disabled={!compareCaseId || compare.pending}
              onClick={() => compare.run()}
            >
              <Scale />
              {compare.pending ? "Retrieving…" : "Compare"}
            </Button>
          </div>

          {compare.error && (
            <p className="mt-2 text-xs text-status-critical">{compare.error.message}</p>
          )}

          {comparison && (
            <div className="mt-3 space-y-3">
              {comparison.note && (
                <p className="text-xs text-ink-tertiary">{comparison.note}</p>
              )}
              {comparison.comparisons.map((c) => (
                <section key={`${c.subjectType}-${c.subjectId}`} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Badge tone={c.subjectType === "contradiction" ? "critical" : "elevated"}>
                      {c.subjectType}
                    </Badge>
                    <p className="min-w-0 flex-1 truncate text-xs text-ink">{c.probe}</p>
                  </div>
                  {c.clauses.length === 0 ? (
                    <p className="rounded-sm border border-dashed border-line px-2.5 py-2 text-2xs text-ink-tertiary">
                      No clause in the library scored above the threshold for this
                      subject.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {c.clauses.map((clause) => (
                        <li key={clause.chunkId}>
                          <ClauseCard clause={clause} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          )}
        </Panel>

        {/* ---------------------------------------------------- library --- */}

        {policies.error ? (
          <ErrorState
            title="Could not load the library"
            description={policies.error.message}
            onRetry={policies.reload}
          />
        ) : policies.initial ? (
          <SkeletonRows rows={4} height="h-16" />
        ) : rows.length === 0 ? (
          <Panel flush>
            <EmptyState
              icon={BookMarked}
              title="The library is empty"
              description="Upload a policy schedule or a set of underwriting rules. Once ingested, its clauses become retrievable evidence for the copilot's ASK_POLICY mode."
              action={
                can("org:manage_settings") ? (
                  <UploadPolicyDialog onUploaded={policies.reload} />
                ) : (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/cases">Back to cases</Link>
                  </Button>
                )
              }
            />
          </Panel>
        ) : (
          <div className="space-y-4">
            <PolicyList title="Active" policies={active} />
            {superseded.length > 0 && (
              <PolicyList
                title="Superseded"
                description="Kept because an answer generated last month must remain traceable to the version that was in force at the time."
                policies={superseded}
              />
            )}
          </div>
        )}
      </div>
    </PageTransition>
  );
}

function PolicyList({
  title,
  description,
  policies,
}: {
  title: string;
  description?: string;
  policies: PolicyDto[];
}) {
  return (
    <Panel
      eyebrow="Versioned"
      title={`${title} · ${policies.length}`}
      description={description}
      flush
    >
      <ul className="divide-y divide-line-subtle">
        {policies.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3.5 py-2.5">
            <div className="min-w-[14rem] flex-1">
              <p className="flex items-center gap-2 text-sm text-ink">
                {p.title}
                <span className="font-mono text-2xs text-ink-tertiary">v{p.version}</span>
                {!p.isActive && <Badge tone="outline">superseded</Badge>}
              </p>
              <p className="mt-0.5 font-mono text-2xs text-ink-tertiary">
                {p.policyKey}
                {p.jurisdiction && ` · ${p.jurisdiction}`}
                {p.effectiveFrom && ` · from ${formatDate(p.effectiveFrom)}`}
              </p>
              {p.tags.length > 0 && (
                <ul className="mt-1 flex flex-wrap gap-1">
                  {p.tags.map((t) => (
                    <li
                      key={t}
                      className="rounded-xs border border-line bg-surface-3 px-1.5 text-2xs text-ink-tertiary"
                    >
                      {t}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex items-center gap-2 font-mono text-2xs">
              <IngestionState policy={p} />
              <span className="text-ink-tertiary">
                {p.chunkCount} chunk{p.chunkCount === 1 ? "" : "s"}
                {p.pageCount !== null && ` · ${p.pageCount}p`}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The policy's own row cannot claim it is searchable until embedding actually
 *  finished; showing "ready" for an unembedded document would promise retrieval
 *  that silently returns nothing. */
function IngestionState({ policy }: { policy: PolicyDto }) {
  if (policy.failureCode) {
    return <Badge tone="critical">{policy.failureCode.toLowerCase()}</Badge>;
  }
  if (policy.embedded) return <Badge tone="stable">indexed</Badge>;
  if (policy.status === "READY") return <Badge tone="elevated">not embedded</Badge>;
  return <Badge tone="info">{(policy.status ?? "queued").toLowerCase()}</Badge>;
}

function ClauseCard({ clause }: { clause: PolicyClauseDto }) {
  return (
    <div className="rounded-sm border border-line-subtle bg-surface-2 px-2.5 py-2">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-2xs text-ink-tertiary">
          {clause.documentName}
          {clause.page !== null && ` · p${clause.page}`}
          {clause.sectionPath && ` · ${clause.sectionPath}`}
        </span>
        {/* Which edition a clause came from is the whole reason the library is
            versioned — a match in a superseded wording is not the current rule. */}
        {clause.version && (
          <Badge tone={clause.isActive === false ? "elevated" : "outline"}>
            v{clause.version}
            {clause.isActive === false && " superseded"}
          </Badge>
        )}
        <span
          className={cn(
            "shrink-0 font-mono text-2xs tabular",
            clause.score >= 0.5 ? "text-accent" : "text-ink-tertiary",
          )}
        >
          {clause.score.toFixed(3)}
        </span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-ink-secondary">{clause.excerpt}</p>
    </div>
  );
}

function UploadPolicyDialog({ onUploaded }: { onUploaded: () => void }) {
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [file, setFile] = React.useState<File | null>(null);
  const [policyKey, setPolicyKey] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [version, setVersion] = React.useState("1.0");
  const [jurisdiction, setJurisdiction] = React.useState("");
  const [tags, setTags] = React.useState("");

  const upload = useAction(
    () =>
      api.uploadPolicy(file!, {
        policyKey: policyKey.trim(),
        title: title.trim(),
        version: version.trim(),
        jurisdiction: jurisdiction.trim() || undefined,
        tags: tags.trim() ? tags.split(",").map((t) => t.trim()) : undefined,
      }),
    {
      onSuccess: (p) => {
        toast({
          tone: "success",
          title: `${p.title} queued`,
          description:
            "Ingestion runs in the background; the row shows indexed once embedding completes.",
        });
        setOpen(false);
        setFile(null);
        setPolicyKey("");
        setTitle("");
        onUploaded();
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Upload refused", description: e.message }),
    },
  );

  const invalid = !file || policyKey.trim().length < 2 || title.trim().length < 2;

  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        <Upload />
        Add policy
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a policy version</DialogTitle>
            <DialogDescription>
              Uploading a new version of an existing key supersedes the previous one.
              The old version is kept, not deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-4 py-3">
            <Field
              label="Document"
              htmlFor="policy-file"
              required
              hint="PDF, image or text. Type is decided from the file header, not its extension."
            >
              <input
                id="policy-file"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.txt,.docx"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="w-full rounded-sm border border-line bg-surface-2 px-2 py-1.5 text-xs text-ink-secondary file:mr-2 file:rounded-xs file:border-0 file:bg-surface-4 file:px-2 file:py-1 file:text-xs file:text-ink"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="Policy key"
                htmlFor="policy-key"
                required
                hint="Stable across versions"
              >
                <Input
                  mono
                  value={policyKey}
                  onChange={(e) => setPolicyKey(e.target.value)}
                  placeholder="MOTOR-COMPREHENSIVE"
                />
              </Field>
              <Field label="Version" htmlFor="policy-version" required>
                <Input mono value={version} onChange={(e) => setVersion(e.target.value)} />
              </Field>
            </div>
            <Field label="Title" htmlFor="policy-title" required>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Jurisdiction" htmlFor="policy-jurisdiction">
                <Input
                  value={jurisdiction}
                  onChange={(e) => setJurisdiction(e.target.value)}
                  placeholder="UK"
                />
              </Field>
              <Field label="Tags" htmlFor="policy-tags" hint="Comma separated">
                <Input value={tags} onChange={(e) => setTags(e.target.value)} />
              </Field>
            </div>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button size="sm" variant="ghost">
                Cancel
              </Button>
            </DialogClose>
            <Button
              size="sm"
              variant="primary"
              disabled={invalid || upload.pending}
              onClick={() => upload.run()}
            >
              <FileUp />
              {upload.pending ? "Uploading…" : "Upload"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
