"use client";

import Link from "next/link";
import { FileText } from "lucide-react";
import type { Citation } from "@/types";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/primitives/tooltip";
import { TraceAnchor, useTrace } from "@/components/spatial/trace-line";

/**
 * The load-bearing component of the whole product.
 *
 * Every AI assertion routes back to its source in one click:
 *   /cases/{id}/documents?doc=DOC-004&page=11&cite=C-114
 * The URL carries the document, page and citation id, so following it reopens
 * the source at the right page with the cited chunk highlighted in the
 * extraction panel - and, because it is all in the URL, the link is shareable
 * (docs/04 §7). The chunk keeps its page and bounding-box provenance; the
 * viewer highlights at the page and chunk level rather than compositing an
 * overlay on the PDF itself.
 */
export function CitationChip({
  citation,
  caseId,
  index,
  className,
}: {
  citation: Citation;
  caseId: string;
  index?: number;
  className?: string;
}) {
  const short = citation.documentName.replace(/\.[a-z0-9]+$/i, "");
  const { setActive } = useTrace();

  // Hover or keyboard focus draws the line to the document this claim rests on.
  // Focus as well as hover, deliberately: the connection is part of the
  // argument, and a keyboard user should not have to click to see it.
  const show = () => setActive(`cite-${citation.id}`, `doc-${citation.documentId}`);
  const hide = () => setActive(null);

  return (
    <Tooltip
      content={
        <span className="block space-y-1">
          <span className="block font-mono text-2xs text-ink-tertiary">
            {citation.documentName} · page {citation.page} · relevance{" "}
            {citation.relevance.toFixed(2)}
          </span>
          <span className="block border-l-2 border-accent/50 pl-2 text-xs italic leading-relaxed text-ink-secondary">
            “{citation.quote}”
          </span>
        </span>
      }
    >
      <TraceAnchor id={`cite-${citation.id}`} className="contents">
      <Link
        href={
          `/cases/${caseId}/documents?doc=${citation.documentId}` +
          `&page=${citation.page}` +
          (citation.chunkId ? `&chunk=${citation.chunkId}` : "") +
          `&cite=${citation.id}`
        }
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        data-cursor="relationship"
        className={cn(
          "inline-flex h-5 max-w-[13rem] items-center gap-1 rounded-xs border border-accent/25 bg-accent/[0.07] px-1.5",
          "font-mono text-2xs text-accent transition-colors duration-fast",
          "hover:border-accent/50 hover:bg-accent/[0.12]",
          className,
        )}
      >
        {index !== undefined && <span className="opacity-70">[{index}]</span>}
        <FileText className="size-2.5 shrink-0 opacity-70" />
        <span className="truncate">
          {short.length > 20 ? `${short.slice(0, 18)}…` : short}
        </span>
        <span className="shrink-0 opacity-70">p.{citation.page}</span>
      </Link>
      </TraceAnchor>
    </Tooltip>
  );
}
