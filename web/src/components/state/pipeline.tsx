"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { AlertTriangle } from "lucide-react";
import { PIPELINE_STAGES, type DocumentRecord } from "@/types";
import { DUR, EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/primitives/tooltip";

const STAGE_LABEL: Record<string, string> = {
  UPLOAD: "Upload",
  VALIDATION: "Validation",
  OCR: "OCR / extraction",
  PARSING: "Parsing",
  CHUNKING: "Chunking",
  EMBEDDINGS: "Embeddings",
  RETRIEVAL: "Indexing",
  ANALYSIS: "AI analysis",
  REVIEW: "Ready for review",
};

/**
 * The pipeline strip, driven by real backend state.
 *
 * `document.stageIndex` and `document.status` come from the worker as it moves
 * through the nine named stages, so this is a readout, not an animation on a
 * timer. There is no generic "processing" state in the product: a named stage is
 * diagnosable and a spinner is not.
 */
export function PipelineStages({
  document: doc,
  live = false,
  size = "sm",
  showLabels = false,
}: {
  document: Pick<
    DocumentRecord,
    "status" | "stageIndex" | "failureStage" | "failureCode" | "failureMessage" | "requiresOcr"
  >;
  live?: boolean;
  size?: "xs" | "sm";
  showLabels?: boolean;
}) {
  const failed = doc.status === "FAILED";
  const ready = doc.status === "READY";
  const current = doc.stageIndex;

  const failedAt = doc.failureStage ? PIPELINE_STAGES.indexOf(doc.failureStage as never) : -1;

  return (
    <div className="space-y-1.5">
      <div
        className="flex items-center gap-[3px]"
        role="img"
        aria-label={
          failed
            ? `Ingestion failed at ${STAGE_LABEL[doc.failureStage ?? ""] ?? "an unknown stage"}`
            : ready
              ? "Ingestion complete"
              : `Stage ${Math.max(0, current) + 1} of ${PIPELINE_STAGES.length}`
        }
      >
        {PIPELINE_STAGES.map((stage, i) => {
          const isFailed = failedAt === i;
          const done = ready || (i < current && !isFailed) || (i === current && ready);
          const reached = i <= current && !isFailed;
          const active = live && !ready && !failed && i === current;

          return (
            <Tooltip
              key={stage}
              content={
                <span className="font-mono text-2xs">
                  {STAGE_LABEL[stage]}
                  {isFailed && ` · ${doc.failureCode}`}
                  {!isFailed && reached && " · complete"}
                  {active && " · running"}
                </span>
              }
            >
              <span
                className={cn(
                  "relative flex-1 overflow-hidden rounded-full",
                  size === "xs" ? "h-[3px]" : "h-1",
                  isFailed
                    ? "bg-status-critical"
                    : done || reached
                      ? "bg-accent"
                      : "bg-surface-3",
                )}
              >
                {active && (
                  <motion.span
                    aria-hidden
                    className="absolute inset-0 bg-accent/50"
                    initial={{ opacity: 0.25 }}
                    animate={{ opacity: [0.25, 0.9, 0.25] }}
                    transition={{ duration: 1.6, repeat: Infinity, ease: EASE.precise }}
                  />
                )}
              </span>
            </Tooltip>
          );
        })}
      </div>

      {showLabels && (
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-2xs text-ink-tertiary">
            {failed ? (
              <span className="inline-flex items-center gap-1 text-status-critical">
                <AlertTriangle className="size-3" />
                {STAGE_LABEL[doc.failureStage ?? ""] ?? doc.failureStage} ·{" "}
                {doc.failureCode}
              </span>
            ) : ready ? (
              "Indexed and retrievable"
            ) : (
              <motion.span
                key={current}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: DUR.fast }}
                className="text-accent"
              >
                {STAGE_LABEL[PIPELINE_STAGES[Math.max(0, Math.min(current, 8))]]}…
              </motion.span>
            )}
          </span>
          <span className="font-mono text-2xs tabular text-ink-tertiary">
            {ready ? "9/9" : `${Math.max(0, Math.min(current + 1, 9))}/9`}
          </span>
        </div>
      )}
    </div>
  );
}
