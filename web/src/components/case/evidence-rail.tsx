"use client";

import * as React from "react";
import Link from "next/link";
import {
  ChevronRight,
  FileText,
  Gavel,
  Loader2,
  Plus,
  RotateCw,
  StickyNote,
  Tag,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import type { DocumentRecord } from "@/types";
import { ApiError, api, type EntityDto } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { DOC_CLASS_LABEL, formatBytes, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { TraceAnchor } from "@/components/spatial/trace-line";
import { Textarea } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { useToast } from "@/components/primitives/toast";
import { DocumentStatusMark } from "@/components/state/indicators";
import { PipelineStages } from "@/components/state/pipeline";
import { EmptyState } from "@/components/feedback/states";
import { EvidenceManifest } from "@/components/case/evidence-manifest";
import { useCaseData } from "@/components/case/case-data";
import { useAction } from "@/hooks/use-resource";

type SectionKey = "evidence" | "entities" | "policies" | "notes";

const ENTITY_LABEL: Record<string, string> = {
  PERSON: "People",
  ORG: "Organisations",
  VEHICLE: "Vehicles",
  LOCATION: "Locations",
  DATE: "Dates",
  MONEY: "Amounts",
  MEASURE: "Measurements",
  POLICY_NUMBER: "Policy numbers",
  CLAIM_ID: "Claim references",
  INVOICE_NUMBER: "Invoice numbers",
  EMAIL: "Emails",
  PHONE: "Phone numbers",
};

export function EvidenceRail() {
  const {
    caseId,
    documents,
    entities,
    notes,
    gaps,
    reload,
    reloadDocuments,
    reloadNotes,
  } = useCaseData();
  const [open, setOpen] = React.useState<Record<SectionKey, boolean>>({
    evidence: true,
    entities: true,
    policies: false,
    notes: false,
  });
  const [dragOver, setDragOver] = React.useState(false);
  const { toast } = useToast();
  const can = useCan();
  const inputRef = React.useRef<HTMLInputElement>(null);

  const toggle = (k: SectionKey) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  const upload = useAction(
    (files: File[]) => api.uploadDocuments(caseId, files),
    {
      onSuccess: (created) => {
        toast({
          tone: "success",
          title: `${created?.length ?? 0} document(s) queued`,
          description:
            "Extraction, OCR, chunking and embedding are running in the background.",
        });
        reload();
      },
      onError: (error) =>
        toast({
          tone: "warning",
          title: "Upload rejected",
          description:
            error instanceof ApiError ? error.message : "The upload could not be accepted.",
        }),
    },
  );

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!can("document:upload")) {
      toast({
        tone: "warning",
        title: "Upload not permitted",
        description: "Your role does not include document:upload.",
      });
      return;
    }
    void upload.run(Array.from(files));
  };

  const policyDocuments = documents.filter((d) => d.isPolicy);

  return (
    <div
      className="flex h-full flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        handleFiles(e.dataTransfer.files);
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        {gaps.length > 0 && (
          <div className="border-b border-line-subtle p-2.5">
            <EvidenceManifest gaps={gaps} />
          </div>
        )}

        <RailSection
          icon={FileText}
          label="Documents"
          count={documents.length}
          open={open.evidence}
          onToggle={() => toggle("evidence")}
        >
          {documents.length === 0 ? (
            <EmptyState
              compact
              icon={Upload}
              title="No evidence yet"
              description="Drop PDFs, scans, text or email exports to begin ingestion."
            />
          ) : (
            <ul className="space-y-0.5">
              {documents.map((d) => (
                /* Trace target: a citation elsewhere in the workspace draws its
                   line to this row. `contents` keeps the anchor out of layout. */
                <TraceAnchor key={d.id} as="li" id={`doc-${d.id}`} className="contents">
                  <DocumentItem
                    caseId={caseId}
                    document={d}
                    onChanged={reloadDocuments}
                  />
                </TraceAnchor>
              ))}
            </ul>
          )}
        </RailSection>

        <RailSection
          icon={Users}
          label="Entities"
          count={entities.length}
          open={open.entities}
          onToggle={() => toggle("entities")}
        >
          {entities.length === 0 ? (
            <p className="px-2 py-3 text-2xs leading-relaxed text-ink-tertiary">
              Entities appear once a document finishes processing.
            </p>
          ) : (
            <EntityGroups entities={entities} caseId={caseId} />
          )}
        </RailSection>

        <RailSection
          icon={Gavel}
          label="Policy documents"
          count={policyDocuments.length}
          open={open.policies}
          onToggle={() => toggle("policies")}
        >
          {policyDocuments.length === 0 ? (
            <p className="px-2 py-3 text-2xs leading-relaxed text-ink-tertiary">
              No document has been classified as a policy schedule. Ask-policy mode
              needs one to answer against.
            </p>
          ) : (
            <ul className="space-y-1">
              {policyDocuments.map((p) => (
                <li
                  key={p.id}
                  className="rounded-sm border border-line-subtle bg-surface-2 p-2"
                >
                  <Link
                    href={`/cases/${caseId}/documents?doc=${p.id}`}
                    className="block truncate text-xs text-ink hover:text-accent"
                  >
                    {p.filename}
                  </Link>
                  <p className="mt-0.5 font-mono text-2xs text-ink-tertiary">
                    {p.pageCount ?? 0} pp · {p.chunkCount} chunks
                  </p>
                </li>
              ))}
            </ul>
          )}
        </RailSection>

        <RailSection
          icon={StickyNote}
          label="Notes"
          count={notes.length}
          open={open.notes}
          onToggle={() => toggle("notes")}
        >
          <NoteComposer caseId={caseId} onAdded={reloadNotes} />
          <ul className="mt-2 space-y-1.5">
            {notes.map((n) => (
              <li
                key={n.id}
                className={cn(
                  "rounded-sm border p-2",
                  n.pinned
                    ? "border-accent/25 bg-accent/[0.05]"
                    : "border-line-subtle bg-surface-2",
                )}
              >
                <p className="text-xs leading-relaxed text-ink-secondary">{n.body}</p>
                <p className="mt-1.5 font-mono text-2xs text-ink-tertiary">
                  {n.author?.name ?? "Unknown"} · {relativeTime(n.createdAt, new Date())}
                </p>
                {n.anchor && (
                  <p className="mt-1 truncate font-mono text-2xs text-accent">
                    ↳ {n.anchor.documentName} p.{n.anchor.page}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </RailSection>
      </div>

      {/* dropzone */}
      <div
        className={cn(
          "shrink-0 border-t border-line-subtle p-2.5 transition-colors duration-fast",
          dragOver && "bg-accent/[0.06]",
        )}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          className="sr-only"
          accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp,.txt,.csv,.eml,.docx"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div
          className={cn(
            "rounded-sm border border-dashed p-3 text-center transition-colors duration-fast",
            dragOver ? "border-accent bg-accent/[0.08]" : "border-line",
          )}
        >
          {upload.pending ? (
            <p className="flex items-center justify-center gap-1.5 text-xs text-accent">
              <Loader2 className="size-3.5 animate-spin" />
              Uploading…
            </p>
          ) : (
            <>
              <p className="text-xs text-ink-secondary">
                {dragOver ? "Release to ingest" : "Drop evidence here"}
              </p>
              <p className="mt-0.5 text-2xs text-ink-tertiary">
                PDF · images · TXT · email · DOCX
              </p>
            </>
          )}
          <Button
            size="xs"
            variant="secondary"
            className="mt-2 w-full"
            disabled={upload.pending || !can("document:upload")}
            onClick={() => inputRef.current?.click()}
          >
            <Plus />
            Browse files
          </Button>
        </div>
      </div>
    </div>
  );
}

function EntityGroups({ entities, caseId }: { entities: EntityDto[]; caseId: string }) {
  const grouped = React.useMemo(() => {
    const map: Record<string, EntityDto[]> = {};
    for (const e of entities) (map[e.entityType] ||= []).push(e);
    return Object.entries(map).sort((a, b) => b[1].length - a[1].length);
  }, [entities]);

  return (
    <div className="space-y-2">
      {grouped.map(([type, items]) => (
        <div key={type}>
          <p className="label-micro px-2 pb-1">
            {ENTITY_LABEL[type] ?? type} · {items.length}
          </p>
          <ul className="space-y-0.5">
            {items.slice(0, 8).map((e) => (
              <li key={e.id}>
                <Link
                  href={`/cases/${caseId}/evidence-map?entity=${e.id}`}
                  className="group flex items-center gap-2 rounded-sm px-2 py-1.5 transition-colors hover:bg-surface-3"
                >
                  <Tag className="size-3 shrink-0 text-ink-tertiary" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-ink">{e.value}</span>
                    <span className="block truncate font-mono text-2xs text-ink-tertiary">
                      {e.mentionCount} mention{e.mentionCount === 1 ? "" : "s"} ·{" "}
                      {e.documentIds.length} doc{e.documentIds.length === 1 ? "" : "s"} ·{" "}
                      {e.confidence.toFixed(2)}
                    </span>
                  </span>
                  {e.crossCaseIds.length > 0 && (
                    <Tooltip
                      content={`Also appears in ${e.crossCaseIds.length} other case${e.crossCaseIds.length === 1 ? "" : "s"}`}
                    >
                      <span className="shrink-0 rounded-xs bg-accent/15 px-1 font-mono text-[9px] text-accent">
                        ×{e.crossCaseIds.length + 1}
                      </span>
                    </Tooltip>
                  )}
                </Link>
              </li>
            ))}
            {items.length > 8 && (
              <li className="px-2 pt-0.5 font-mono text-2xs text-ink-tertiary">
                +{items.length - 8} more
              </li>
            )}
          </ul>
        </div>
      ))}
    </div>
  );
}

function NoteComposer({ caseId, onAdded }: { caseId: string; onAdded: () => void }) {
  const [body, setBody] = React.useState("");
  const { toast } = useToast();
  const can = useCan();

  const add = useAction((text: string) => api.createNote(caseId, text), {
    onSuccess: () => {
      setBody("");
      onAdded();
      toast({ tone: "success", title: "Note added to the case ledger" });
    },
    onError: (e) => toast({ tone: "warning", title: "Note failed", description: e.message }),
  });

  if (!can("case:update")) return null;

  return (
    <form
      className="space-y-1.5 px-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim()) void add.run(body.trim());
      }}
    >
      <label htmlFor="note-body" className="sr-only">
        Add a case note
      </label>
      <Textarea
        id="note-body"
        rows={2}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Add a note…"
        data-cursor-native="true"
        className="text-xs"
      />
      <Button
        type="submit"
        size="xs"
        variant="secondary"
        className="w-full"
        disabled={!body.trim() || add.pending}
      >
        {add.pending ? "Saving…" : "Add note"}
      </Button>
    </form>
  );
}

function RailSection({
  icon: Icon,
  label,
  count,
  open,
  onToggle,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-line-subtle">
      <h2>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-surface-2"
        >
          <ChevronRight
            className={cn(
              "size-3 shrink-0 text-ink-tertiary transition-transform duration-fast",
              open && "rotate-90",
            )}
          />
          <Icon className="size-3.5 shrink-0 text-ink-tertiary" />
          <span className="flex-1 text-xs font-medium text-ink-secondary">{label}</span>
          <span className="font-mono text-2xs tabular text-ink-tertiary">{count}</span>
        </button>
      </h2>
      {open && <div className="px-1.5 pb-2.5">{children}</div>}
    </section>
  );
}

function DocumentItem({
  caseId,
  document: d,
  onChanged,
}: {
  caseId: string;
  document: DocumentRecord;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const can = useCan();
  const failed = d.status === "FAILED";
  const processing = !["READY", "FAILED", "SUPERSEDED", "QUARANTINED"].includes(d.status);

  const retry = useAction(() => api.retryDocument(d.id), {
    onSuccess: () => {
      toast({
        tone: "info",
        title: "Reprocessing queued",
        description: `${d.filename} will re-run from the start of the pipeline.`,
      });
      onChanged();
    },
    onError: (e) => toast({ tone: "warning", title: "Retry failed", description: e.message }),
  });

  const remove = useAction(() => api.deleteDocument(d.id), {
    onSuccess: () => {
      toast({ tone: "info", title: `${d.filename} removed from the case` });
      onChanged();
    },
    onError: (e) => toast({ tone: "warning", title: "Delete failed", description: e.message }),
  });

  // No <li> here: the caller wraps each row in a `TraceAnchor as="li"`, and
  // nesting a second one produced `li > li` - invalid HTML, and a hydration
  // error React reported on every case route.
  return (
    <div
      className={cn(
        "block rounded-sm px-2 py-1.5 transition-colors duration-fast",
        failed
          ? "border border-status-critical/25 bg-status-critical/[0.05]"
          : "hover:bg-surface-3",
      )}
    >
        <div className="flex items-center gap-2">
          <FileText className="size-3.5 shrink-0 text-ink-tertiary" />
          <Link
            href={`/cases/${caseId}/documents?doc=${d.id}`}
            data-cursor="document"
            className="min-w-0 flex-1"
          >
            <span className="block truncate text-xs text-ink">{d.filename}</span>
            <span className="block truncate font-mono text-2xs text-ink-tertiary">
              {DOC_CLASS_LABEL[d.docClass] ?? d.docClass}
              {d.pageCount ? ` · ${d.pageCount} pp` : ""}
              {d.chunkCount ? ` · ${d.chunkCount} chunks` : ""} ·{" "}
              {formatBytes(d.byteSize)}
            </span>
          </Link>
          <DocumentStatusMark status={d.status} compact />
        </div>

        {(processing || failed) && (
          <div className="mt-1.5 pl-[22px]">
            <PipelineStages document={d} live={processing} size="xs" />
          </div>
        )}

        {failed && (
          <div className="mt-1.5 space-y-1.5 pl-[22px]">
            <p className="text-2xs leading-relaxed text-status-critical">
              {d.failureMessage}
            </p>
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="secondary"
                disabled={retry.pending || !can("document:retry")}
                onClick={() => retry.run()}
              >
                <RotateCw />
                Retry · attempt {d.retryCount + 2}
              </Button>
              {can("document:delete") && (
                <Tooltip content="Remove from the case">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={remove.pending}
                    onClick={() => remove.run()}
                    aria-label={`Delete ${d.filename}`}
                  >
                    <Trash2 />
                  </Button>
                </Tooltip>
              )}
            </div>
          </div>
        )}

        {d.ocrUsed && d.ocrConfidence !== null && d.status === "READY" && (
          <p
            className={cn(
              "mt-1 pl-[22px] font-mono text-2xs",
              d.ocrConfidence < 0.85 ? "text-status-elevated" : "text-ink-tertiary",
            )}
          >
            OCR {d.ocrConfidence.toFixed(2)}
            {d.ocrConfidence < 0.85 && " · extractions capped by source quality"}
          </p>
        )}
    </div>
  );
}
