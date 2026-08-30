"use client";

import * as React from "react";
import type { CaseDetail, CaseEvent, Contradiction, DocumentRecord, Finding } from "@/types";
import { api, type CaseNoteDto, type EntityDto, type GapDto } from "@/lib/api";
import { useResource } from "@/hooks/use-resource";
import { useCaseStream } from "@/hooks/use-resource";
import { field } from "@/components/field/field-store";

/**
 * One fetch of the case aggregate, shared by the workspace shell and every tab.
 *
 * Tabs are route changes but the shell persists, so fetching per-tab would
 * re-request the same rails on every switch. The live SSE stream patches this
 * same state, which is why a stream frame and a manual refresh converge.
 */
interface CaseData {
  caseId: string;
  detail: CaseDetail | undefined;
  documents: DocumentRecord[];
  entities: EntityDto[];
  findings: Finding[];
  contradictions: Contradiction[];
  notes: CaseNoteDto[];
  gaps: GapDto[];
  events: CaseEvent[];
  loading: boolean;
  initial: boolean;
  error: Error | null;
  streaming: boolean;
  /** Documents still moving through the pipeline. */
  processingCount: number;
  reload: () => void;
  reloadDocuments: () => void;
  reloadFindings: () => void;
  reloadContradictions: () => void;
  reloadNotes: () => void;
  reloadEvents: () => void;
}

const CaseContext = React.createContext<CaseData | null>(null);

export function useCaseData() {
  const ctx = React.useContext(CaseContext);
  if (!ctx) throw new Error("useCaseData must be used inside <CaseDataProvider>");
  return ctx;
}

const PROCESSING = new Set([
  "UPLOADED", "QUEUED", "VALIDATING", "EXTRACTING", "OCR",
  "PARSING", "CHUNKING", "EMBEDDING", "INDEXING", "ANALYSING",
]);

export function CaseDataProvider({
  caseId,
  children,
}: {
  caseId: string;
  children: React.ReactNode;
}) {
  const detail = useResource(() => api.getCase(caseId), [caseId]);
  const documents = useResource(() => api.listDocuments(caseId), [caseId]);
  const entities = useResource(() => api.listEntities(caseId), [caseId]);
  const findings = useResource(() => api.listFindings(caseId), [caseId]);
  const contradictions = useResource(() => api.listContradictions(caseId), [caseId]);
  const notes = useResource(() => api.listNotes(caseId), [caseId]);
  const gaps = useResource(() => api.coverage(caseId), [caseId]);
  const events = useResource(() => api.listEvents(caseId), [caseId]);

  const processingCount = (documents.data ?? []).filter((d) =>
    PROCESSING.has(d.status),
  ).length;

  const reloadAll = React.useCallback(() => {
    detail.reload();
    documents.reload();
    entities.reload();
    findings.reload();
    contradictions.reload();
    gaps.reload();
    events.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live updates. A document reaching a terminal state is the moment the
  // derived data (entities, findings, contradictions, risk) actually changes,
  // so that is when the aggregate is refetched rather than on every frame.
  // The stream URL is now asynchronous: a ticket is exchanged for over an
  // authenticated request first, so the access token never enters a URL.
  const [streamUrl, setStreamUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    api
      .streamTicket(caseId)
      .then(({ ticket }) => {
        if (!cancelled) setStreamUrl(api.streamUrl(caseId, ticket));
      })
      .catch(() => {
        // Live updates are an enhancement — the polling fallback below keeps
        // the pipeline visual moving, so a failed ticket is not an error state.
        if (!cancelled) setStreamUrl(null);
      });
    return () => {
      cancelled = true;
      setStreamUrl(null);
    };
  }, [caseId]);
  const { connected } = useCaseStream(streamUrl, {
    onDocumentStatus: (status) => {
      documents.setData((prev) =>
        (prev ?? []).map((d) =>
          d.id === status.id
            ? {
                ...d,
                status: status.status as DocumentRecord["status"],
                stageIndex: Number(status.stageIndex ?? d.stageIndex),
                failureCode: (status.failureCode as string) ?? undefined,
                failureMessage: (status.failureMessage as string) ?? undefined,
                pageCount: (status.pageCount as number) ?? d.pageCount,
                chunkCount: (status.chunkCount as number) ?? d.chunkCount,
              }
            : d,
        ),
      );
      if (status.status === "READY" || status.status === "FAILED") {
        reloadAll();
      }
    },
    onEvent: () => events.reload(),
  });

  // Fallback poll while anything is in flight: SSE can be dropped by a proxy,
  // and the pipeline visual must not silently stall.
  React.useEffect(() => {
    if (processingCount === 0 || connected) return;
    const id = setInterval(() => documents.reload(), 3000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processingCount, connected]);

  // The field mirrors real ingestion, not a decorative loop: while documents
  // are actually moving through the pipeline the environment carries that,
  // and it settles the moment the queue drains. Progress is the share of this
  // case's documents already finished, so the field's energy tracks the work
  // remaining rather than counting up on a timer.
  const totalDocuments = (documents.data ?? []).length;
  React.useEffect(() => {
    if (processingCount === 0) {
      field.signal({ kind: "idle" });
      return;
    }
    field.signal({
      kind: "processing",
      progress:
        totalDocuments > 0 ? 1 - processingCount / totalDocuments : 0,
    });
  }, [processingCount, totalDocuments]);

  const value = React.useMemo<CaseData>(
    () => ({
      caseId,
      detail: detail.data,
      documents: documents.data ?? [],
      entities: entities.data ?? [],
      findings: findings.data ?? [],
      contradictions: contradictions.data ?? [],
      notes: notes.data ?? [],
      gaps: gaps.data ?? [],
      events: events.data ?? [],
      loading: detail.loading || documents.loading,
      initial: detail.initial,
      error: detail.error,
      streaming: connected,
      processingCount,
      reload: reloadAll,
      reloadDocuments: documents.reload,
      reloadFindings: findings.reload,
      reloadContradictions: contradictions.reload,
      reloadNotes: notes.reload,
      reloadEvents: events.reload,
    }),
    [
      caseId, detail.data, detail.loading, detail.initial, detail.error,
      documents.data, documents.loading, documents.reload,
      entities.data, findings.data, findings.reload,
      contradictions.data, contradictions.reload,
      notes.data, notes.reload, gaps.data, events.data, events.reload,
      connected, processingCount, reloadAll,
    ],
  );

  return <CaseContext.Provider value={value}>{children}</CaseContext.Provider>;
}
