"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Layers,
  ScanLine,
  Table2,
} from "lucide-react";
import { api, type ChunkDto, type DocumentDetailDto, type PageDto } from "@/lib/api";
import { useDocumentBlob } from "@/hooks/use-document-blob";
import { DOC_CLASS_LABEL, formatBytes, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Segmented } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/feedback/states";
import { PipelineStages } from "@/components/state/pipeline";
import { SceneWrapper } from "@/components/three/scene-wrapper";
import { DocumentStackScene } from "@/components/three/lazy";
import { useCaseData } from "@/components/case/case-data";
import { useResource } from "@/hooks/use-resource";

/**
 * Three-zone document view: page thumbnails, the document itself, and the
 * extracted intelligence for the current page.
 *
 * The centre pane renders the *real stored file* for PDFs and images. A
 * citation deep-link (`?doc=…&page=…&cite=…`) selects the document, jumps to the
 * page and highlights the chunk that supports the claim.
 */
/**
 * Save a stored original.
 *
 * Fetches with credentials, then hands the browser a short-lived object URL to
 * download. The URL is revoked immediately afterwards — the click has already
 * been dispatched by then, so the download is unaffected and the blob is not
 * pinned in memory for the lifetime of the tab.
 */
async function downloadOriginal(documentId: string, filename: string) {
  const blob = await api.documentBlob(documentId);
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(href);
}


export function DocumentViewer() {
  const { caseId, documents, entities } = useCaseData();
  const router = useRouter();
  const params = useSearchParams();

  const docId = params.get("doc") ?? documents[0]?.id;
  const pageParam = Number(params.get("page") ?? 1);
  const citeChunkId = params.get("chunk");

  const [mode, setMode] = React.useState<"page" | "layers">("page");
  const [activeLayer, setActiveLayer] = React.useState<number | null>(null);
  const [current, setCurrent] = React.useState(pageParam);

  React.useEffect(() => setCurrent(pageParam), [pageParam, docId]);

  const detail = useResource<DocumentDetailDto | null>(
    () => (docId ? api.getDocument(docId) : Promise.resolve(null)),
    [docId],
  );
  const chunks = useResource<ChunkDto[]>(
    () => (docId ? api.listChunks(docId) : Promise.resolve([])),
    [docId],
  );

  if (documents.length === 0) {
    return (
      <EmptyState
        icon={FileText}
        title="No evidence yet"
        description="Drop PDFs, scans, text or email exports into the evidence rail to begin ingestion."
      />
    );
  }

  const doc = detail.data;
  const page: PageDto | undefined =
    doc?.pages.find((p) => p.pageNumber === current) ?? doc?.pages[0];
  const pageChunks = (chunks.data ?? []).filter(
    (c) => (c.pageNumber ?? 1) === (page?.pageNumber ?? 1),
  );
  const pageEntities = entities.filter((e) => docId && e.documentIds.includes(docId));

  const setDoc = (id: string) => {
    router.push(`/cases/${caseId}/documents?doc=${id}`, { scroll: false });
  };

  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_1fr] gap-3 p-3 xl:grid-cols-[14rem_1fr] xl:grid-rows-1">
      {/* left: documents + page thumbnails */}
      <nav aria-label="Documents" className="surface-e1 min-h-0 overflow-y-auto p-1.5">
        <p className="label-micro px-1.5 pb-1.5 pt-1">Documents · {documents.length}</p>
        <ul className="space-y-0.5">
          {documents.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                onClick={() => setDoc(d.id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-colors duration-fast",
                  d.id === docId
                    ? "bg-surface-3 text-ink"
                    : "text-ink-secondary hover:bg-surface-2",
                )}
              >
                <FileText className="size-3.5 shrink-0 text-ink-tertiary" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs">{d.filename}</span>
                  <span className="block font-mono text-2xs text-ink-tertiary">
                    {DOC_CLASS_LABEL[d.docClass] ?? d.docClass}
                  </span>
                </span>
                {d.status === "FAILED" && (
                  <span className="size-1.5 shrink-0 rounded-full bg-status-critical" />
                )}
              </button>
            </li>
          ))}
        </ul>

        {doc && doc.pages.length > 1 && (
          <div className="mt-3 border-t border-line-subtle pt-2">
            <p className="label-micro px-1.5 pb-1.5">Pages · {doc.pages.length}</p>
            <ul className="grid grid-cols-3 gap-1.5 px-1.5">
              {doc.pages.map((p) => (
                <li key={p.pageNumber}>
                  <button
                    type="button"
                    onClick={() => setCurrent(p.pageNumber)}
                    aria-current={p.pageNumber === current}
                    className={cn(
                      "flex aspect-[1/1.414] w-full flex-col items-center justify-center rounded-xs border text-center transition-colors",
                      p.pageNumber === current
                        ? "border-accent bg-accent/[0.08] text-accent"
                        : "border-line-subtle bg-surface-2 text-ink-tertiary hover:border-line",
                    )}
                  >
                    <span className="font-mono text-2xs">{p.pageNumber}</span>
                    {p.ocrUsed && <ScanLine className="mt-0.5 size-2.5" />}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>

      {/* right: viewer */}
      <div className="flex min-h-0 flex-col gap-3">
        {detail.initial ? (
          <SkeletonRows rows={4} height="h-20" />
        ) : detail.error ? (
          <ErrorState
            title="Could not load the document"
            description={detail.error.message}
            onRetry={detail.reload}
          />
        ) : doc ? (
          <>
            <header className="surface-e1 flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-medium text-ink">{doc.filename}</h2>
                <p className="mt-0.5 font-mono text-2xs text-ink-tertiary">
                  {DOC_CLASS_LABEL[doc.docClass] ?? doc.docClass}
                  {doc.docClassConfidence !== null &&
                    ` · classified ${doc.docClassConfidence.toFixed(2)}`}
                  {" · "}
                  {formatBytes(doc.byteSize)}
                  {doc.pageCount ? ` · ${doc.pageCount} pages` : ""}
                  {doc.chunkCount ? ` · ${doc.chunkCount} chunks` : ""}
                  {doc.extractionMethod ? ` · ${doc.extractionMethod}` : ""}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {doc.language && (
                  <Tooltip content="Detected document language">
                    <span className="inline-flex h-6 items-center rounded-xs border border-line bg-surface-3 px-2 font-mono text-2xs uppercase text-ink-tertiary">
                      {doc.language}
                    </span>
                  </Tooltip>
                )}
                {doc.hasTables && (
                  <Tooltip content="Tabular content detected during layout analysis">
                    <span className="inline-flex h-6 items-center gap-1 rounded-xs border border-line bg-surface-3 px-2 font-mono text-2xs text-ink-tertiary">
                      <Table2 className="size-3" />
                      tables
                    </span>
                  </Tooltip>
                )}
                {doc.ocrUsed && doc.ocrConfidence !== null && (
                  <Tooltip
                    content={`Text-layer coverage ${formatPercent(doc.textLayerCoverage ?? 0, 0)} triggered OCR. Extraction confidence is capped by this value.`}
                  >
                    <span
                      className={cn(
                        "inline-flex h-6 items-center gap-1.5 rounded-xs border px-2 font-mono text-2xs",
                        doc.ocrConfidence < 0.85
                          ? "border-status-elevated/40 bg-status-elevated/10 text-status-elevated"
                          : "border-line bg-surface-3 text-ink-tertiary",
                      )}
                    >
                      <ScanLine className="size-3" />
                      OCR {doc.ocrConfidence.toFixed(2)}
                    </span>
                  </Tooltip>
                )}
                {/* Downloads go through an authenticated fetch for the same
                    reason the viewer does: a plain href sends no bearer header,
                    so this link produced a 401 page rather than the file. */}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => void downloadOriginal(doc.id, doc.filename)}
                >
                  <Download />
                  Original
                </Button>
                <Segmented
                  label="Document view mode"
                  size="xs"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: "page", label: "Page", icon: <FileText className="size-3" /> },
                    { value: "layers", label: "Layers", icon: <Layers className="size-3" /> },
                  ]}
                />
              </div>

              <div className="w-full">
                <PipelineStages
                  document={doc}
                  live={!["READY", "FAILED"].includes(doc.status)}
                  showLabels
                />
              </div>
            </header>

            {doc.status === "FAILED" ? (
              <ErrorState
                title={`Ingestion failed at ${doc.failureStage}`}
                description={doc.failureMessage ?? "The document could not be processed."}
                stillWorks="The original file is stored and downloadable. Other documents in this case are unaffected."
                traceId={`${doc.id.slice(0, 8)}·${doc.failureCode?.toLowerCase()}`}
              />
            ) : mode === "layers" ? (
              <div className="min-h-0 flex-1">
                <SceneWrapper
                  label="Document processing layers"
                  minHeight="min-h-[22rem]"
                  camera={{ position: [16, 6, 26], fov: 42 }}
                  fallback={
                    <ul className="space-y-1.5">
                      {LAYERS(doc).map((l, i) => (
                        <li
                          key={l.label}
                          className="flex items-center gap-2.5 rounded-sm border border-line-subtle bg-surface-2 px-3 py-2"
                        >
                          <span className="font-mono text-2xs text-ink-tertiary">
                            {String(i + 1).padStart(2, "0")}
                          </span>
                          <span className="flex-1 text-xs text-ink">{l.label}</span>
                          <span className="font-mono text-2xs text-ink-tertiary">
                            {l.detail}
                          </span>
                        </li>
                      ))}
                    </ul>
                  }
                >
                  <DocumentStackScene
                    layers={LAYERS(doc)}
                    activeIndex={activeLayer}
                    onSelect={setActiveLayer}
                  />
                </SceneWrapper>
              </div>
            ) : (
              <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[1fr_17rem]">
                <PageCanvas
                  doc={doc}
                  page={page}
                  current={current}
                  onPrev={() => setCurrent((c) => Math.max(1, c - 1))}
                  onNext={() =>
                    setCurrent((c) => Math.min(doc.pageCount ?? c, c + 1))
                  }
                />
                <ExtractedPanel
                  page={page}
                  chunks={pageChunks}
                  citeChunkId={citeChunkId}
                  entityCount={pageEntities.length}
                  doc={doc}
                />
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- canvas ---- */

function PageCanvas({
  doc,
  page,
  current,
  onPrev,
  onNext,
}: {
  doc: DocumentDetailDto;
  page: PageDto | undefined;
  current: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  const isPdf = doc.mimeType === "application/pdf";
  const isImage = doc.mimeType.startsWith("image/");
  // Authenticated fetch → object URL. A bare API path here loads without the
  // bearer header and comes back 401; a token in the query string would leak
  // the credential into history and logs.
  const needsBinary = isPdf || isImage;
  const { url: src, error: srcError, loading: srcLoading } = useDocumentBlob(
    needsBinary ? doc.id : null,
  );

  return (
    <div className="surface-e1 flex min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line-subtle px-3 py-1.5">
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={current <= 1}
          onClick={onPrev}
          aria-label="Previous page"
        >
          <ChevronLeft />
        </Button>
        <span className="font-mono text-2xs tabular text-ink-tertiary">
          page {current} of {doc.pageCount ?? 1}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={current >= (doc.pageCount ?? 1)}
          onClick={onNext}
          aria-label="Next page"
        >
          <ChevronRight />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3">
        {needsBinary && srcError ? (
          <div
            role="alert"
            className="mx-auto max-w-md rounded-sm border border-status-critical/30 bg-status-critical/[0.06] p-4 text-xs leading-relaxed text-ink-secondary"
          >
            The stored original could not be loaded. {srcError.message} The
            extracted text on this page is unaffected.
          </div>
        ) : needsBinary && (srcLoading || !src) ? (
          <div className="flex h-full min-h-[24rem] items-center justify-center">
            <span className="font-mono text-2xs uppercase tracking-[0.14em] text-ink-tertiary">
              Loading original…
            </span>
          </div>
        ) : isPdf ? (
          // The stored PDF, rendered by the browser's own viewer from a blob.
          // Native text selection and search come for free; the extraction
          // overlay lives in the right panel rather than composited on top,
          // because an iframe cannot be reliably annotated across browsers.
          <iframe
            key={`${doc.id}-${current}`}
            title={doc.filename}
            src={`${src}#page=${current}&view=FitH`}
            className="h-full min-h-[32rem] w-full rounded-sm border border-line bg-surface-3"
            data-cursor-native="true"
          />
        ) : isImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src ?? undefined}
            alt={doc.filename}
            className="mx-auto max-h-full rounded-sm border border-line bg-surface-3"
          />
        ) : (
          <div
            className="relative mx-auto w-full max-w-2xl rounded-sm border border-line bg-surface-3 p-6"
            data-cursor="evidence"
          >
            <div className="absolute inset-0 bg-scanline opacity-[0.18]" aria-hidden />
            <pre className="relative whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-ink-secondary">
              {page?.text || "No text extracted for this page."}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------- extracted panel ----- */

function ExtractedPanel({
  page,
  chunks,
  citeChunkId,
  entityCount,
  doc,
}: {
  page: PageDto | undefined;
  chunks: ChunkDto[];
  citeChunkId: string | null;
  entityCount: number;
  doc: DocumentDetailDto;
}) {
  return (
    <aside className="surface-e1 min-h-0 space-y-4 overflow-y-auto p-3">
      <section>
        <h3 className="label-micro mb-2">Retrievable chunks · {chunks.length}</h3>
        {chunks.length === 0 ? (
          <p className="text-xs leading-relaxed text-ink-tertiary">
            No chunk was produced for this page.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {chunks.map((c) => (
              <li
                key={c.id}
                className={cn(
                  "rounded-sm border p-2 transition-colors",
                  c.id === citeChunkId
                    ? "border-accent bg-accent/[0.10] shadow-glow"
                    : "border-line-subtle bg-surface-2",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-2xs text-ink-tertiary">
                    #{c.ordinal} · {c.tokenCount} tok · {c.strategy}
                  </span>
                  {c.id === citeChunkId && (
                    <span className="shrink-0 rounded-xs bg-accent/20 px-1 font-mono text-[9px] text-accent">
                      cited
                    </span>
                  )}
                </div>
                {c.sectionPath && (
                  <p className="mt-0.5 truncate font-mono text-2xs text-accent">
                    {c.sectionPath}
                  </p>
                )}
                <p className="mt-1 line-clamp-4 text-2xs leading-relaxed text-ink-secondary">
                  {c.content}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {page && page.regions.length > 0 && (
        <section className="border-t border-line-subtle pt-3">
          <h3 className="label-micro mb-2">Layout regions · {page.regions.length}</h3>
          <ul className="space-y-1">
            {page.regions.slice(0, 12).map((r) => (
              <li
                key={r.id}
                className="flex items-center justify-between gap-2 rounded-sm bg-surface-2 px-2 py-1"
              >
                <span className="truncate text-2xs text-ink-secondary">{r.label}</span>
                <span className="shrink-0 font-mono text-[9px] uppercase text-ink-tertiary">
                  {r.kind}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="border-t border-line-subtle pt-3">
        <h3 className="label-micro mb-2">Extraction quality</h3>
        <dl className="space-y-1">
          {[
            ["Method", doc.extractionMethod ?? "—"],
            ["Text-layer coverage", formatPercent(doc.textLayerCoverage ?? 0, 0)],
            ["OCR", doc.ocrUsed ? `yes · ${doc.ocrConfidence?.toFixed(2)}` : "not required"],
            ["Characters", String(doc.charCount)],
            ["Entities in document", String(entityCount)],
            ["Chunk strategy", doc.chunkStrategy ?? "—"],
          ].map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-2">
              <dt className="text-2xs text-ink-tertiary">{k}</dt>
              <dd className="font-mono text-2xs text-ink-secondary">{v}</dd>
            </div>
          ))}
        </dl>
        {doc.ocrUsed && (doc.ocrConfidence ?? 1) < 0.85 && (
          <p className="mt-2.5 border-t border-line-subtle pt-2.5 text-2xs leading-relaxed text-status-elevated">
            This document was read by OCR at {doc.ocrConfidence?.toFixed(2)}.
            Extraction confidence is capped at the source quality, so a confident
            extractor cannot launder a bad scan into a trusted fact.
          </p>
        )}
      </section>
    </aside>
  );
}

function LAYERS(doc: DocumentDetailDto) {
  return [
    { label: "Original", detail: doc.mimeType, status: "ok" as const },
    {
      label: doc.ocrUsed ? "Deskew + denoise" : "Native text layer",
      detail: doc.ocrUsed ? "applied" : formatPercent(doc.textLayerCoverage ?? 0, 0),
      status: "ok" as const,
    },
    {
      label: doc.ocrUsed ? "OCR text layer" : "Extracted text",
      detail: doc.ocrUsed
        ? `conf ${doc.ocrConfidence?.toFixed(2)}`
        : `${doc.charCount} chars`,
      status:
        doc.ocrUsed && (doc.ocrConfidence ?? 1) < 0.85 ? ("warn" as const) : ("ok" as const),
    },
    { label: "Layout + reading order", detail: `${doc.pageCount ?? 0} pages`, status: "ok" as const },
    {
      label: "Chunk boundaries",
      detail: `${doc.chunkCount} chunks`,
      status: "ok" as const,
    },
  ];
}
