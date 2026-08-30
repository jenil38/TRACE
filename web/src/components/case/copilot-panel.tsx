"use client";

import * as React from "react";
import {
  ArrowUp,
  Bot,
  ChevronDown,
  Quote,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  ApiError,
  api,
  type AskResponseDto,
  type CopilotMode,
} from "@/lib/api";
import { useCan } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Input } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { CitationChip } from "@/components/case/citation-chip";
import { useCaseData } from "@/components/case/case-data";
import { useAction } from "@/hooks/use-resource";
import { field } from "@/components/field/field-store";
import {
  ProgressiveReveal,
  RetrievalStages,
  Stage,
} from "@/components/motion/progressive-reveal";

/**
 * Investigation copilot, not a chatbot: seven bounded modes, each with its own
 * retrieval shape. Every answer renders its citations, its confidence, and a
 * "Why this answer?" panel exposing the full ranked retrieval trace.
 */

export const MODES: { value: CopilotMode; label: string; hint: string; needsDocs?: number }[] = [
  { value: "ASK_CASE", label: "Ask case", hint: "All indexed evidence on this case" },
  { value: "ASK_DOCUMENT", label: "Ask document", hint: "One selected document", needsDocs: 1 },
  { value: "ASK_POLICY", label: "Ask policy", hint: "Policy corpus only" },
  { value: "COMPARE_DOCUMENTS", label: "Compare", hint: "Two or more documents", needsDocs: 2 },
  { value: "FIND_CONTRADICTIONS", label: "Contradictions", hint: "Conflicting assertions" },
  { value: "FIND_MISSING_EVIDENCE", label: "Missing evidence", hint: "Manifest gaps" },
  { value: "SUMMARIZE_TIMELINE", label: "Timeline", hint: "Dated statements in order" },
];

const SUGGESTIONS: Record<string, string[]> = {
  ASK_CASE: [
    "What is the notification window for a loss?",
    "What is the claimed amount?",
    "What was the odometer reading?",
  ],
  ASK_POLICY: [
    "What is the total loss settlement basis?",
    "Which exclusions apply?",
  ],
  FIND_CONTRADICTIONS: ["Which facts disagree across documents?"],
  FIND_MISSING_EVIDENCE: ["What evidence is still outstanding?"],
  SUMMARIZE_TIMELINE: ["Reconstruct the sequence of events."],
};

export function CopilotPanel() {
  const { caseId, documents } = useCaseData();
  const can = useCan();
  const [mode, setMode] = React.useState<CopilotMode>("ASK_CASE");
  const [selectedDocs, setSelectedDocs] = React.useState<string[]>([]);
  const [question, setQuestion] = React.useState("");
  const [answers, setAnswers] = React.useState<AskResponseDto[]>([]);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  const readyDocs = documents.filter((d) => d.status === "READY");
  const modeSpec = MODES.find((m) => m.value === mode)!;
  const needs = modeSpec.needsDocs ?? 0;
  const docsSatisfied = selectedDocs.length >= needs;

  const ask = useAction(
    (q: string) =>
      api.ask(caseId, {
        question: q,
        mode,
        documentIds: needs > 0 ? selectedDocs : undefined,
      }),
    {
      onSuccess: (result) => {
        if (result) setAnswers((prev) => [...prev, result]);
        setErrorText(null);
      },
      onError: (error) =>
        setErrorText(
          error instanceof ApiError ? error.message : "The copilot could not be reached.",
        ),
    },
  );

  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [answers.length, ask.pending]);

  const submit = (q: string) => {
    const text = q.trim();
    if (!text || ask.pending || !docsSatisfied) return;
    // The environment reacts to the retrieval, not to the keystroke.
    field.signal({ kind: "query" });
    setQuestion("");
    void ask.run(text);
  };

  if (!can("ai:invoke")) {
    return (
      <section className="border-b border-line-subtle p-3">
        <h3 className="label-micro mb-2 flex items-center gap-1.5">
          <Bot className="size-3" />
          AI Copilot
        </h3>
        <p className="text-xs leading-relaxed text-ink-tertiary">
          Your role does not include <span className="font-mono">ai:invoke</span>, so
          the copilot is unavailable. Findings and citations remain readable.
        </p>
      </section>
    );
  }

  return (
    // `shrink-0`, not `min-h-0`. The rail is the scroll container, so this
    // section must keep its natural height; `min-h-0` let flexbox compress it
    // to a fraction of its content while the content itself stayed full size
    // and overlapped the panel below. Its own answer list scrolls internally.
    <section className="flex shrink-0 flex-col border-b border-line-subtle">
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <h3 className="label-micro flex items-center gap-1.5">
          <Bot className="size-3 text-accent" />
          AI Copilot
        </h3>
        {answers.length > 0 && (
          <button
            type="button"
            onClick={() => setAnswers([])}
            className="inline-flex items-center gap-1 font-mono text-2xs text-ink-tertiary transition-colors hover:text-ink"
          >
            <Trash2 className="size-2.5" />
            clear
          </button>
        )}
      </div>

      {/* mode selector */}
      <div className="flex flex-wrap gap-1 px-3 pb-2">
        {MODES.map((m) => (
          <Tooltip key={m.value} content={m.hint}>
            <button
              type="button"
              onClick={() => {
                setMode(m.value);
                setErrorText(null);
              }}
              aria-pressed={mode === m.value}
              className={cn(
                "h-5 rounded-xs border px-1.5 text-2xs transition-colors duration-fast",
                mode === m.value
                  ? "border-accent/40 bg-accent/[0.10] text-accent"
                  : "border-line-subtle bg-surface-2 text-ink-tertiary hover:text-ink-secondary",
              )}
            >
              {m.label}
            </button>
          </Tooltip>
        ))}
      </div>

      {/* document scope, only where the mode needs it */}
      {needs > 0 && (
        <div className="border-t border-line-subtle px-3 py-2">
          <p className="label-micro mb-1.5">
            Select {needs === 1 ? "a document" : `at least ${needs} documents`} ·{" "}
            {selectedDocs.length} chosen
          </p>
          <ul className="max-h-28 space-y-0.5 overflow-y-auto">
            {readyDocs.map((d) => {
              const checked = selectedDocs.includes(d.id);
              return (
                <li key={d.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1 hover:bg-surface-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedDocs((prev) =>
                          checked ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                        )
                      }
                      className="size-3 accent-[hsl(var(--accent))]"
                    />
                    <span className="truncate text-xs text-ink-secondary">{d.filename}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div ref={scrollRef} className="max-h-[26rem] min-h-0 space-y-3 overflow-y-auto px-3 pb-3">
        {answers.length === 0 && !ask.pending && (
          <>
            <p className="text-xs leading-relaxed text-ink-secondary">
              Answers are drawn only from this case&apos;s indexed evidence
              {mode === "ASK_POLICY" ? " policy corpus" : ""} and always carry
              citations. If nothing clears the relevance threshold, the copilot
              declines rather than guessing.
            </p>
            <ul className="space-y-1">
              {(SUGGESTIONS[mode] ?? SUGGESTIONS.ASK_CASE).map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => submit(s)}
                    disabled={!docsSatisfied}
                    className="flex w-full items-start gap-1.5 rounded-sm border border-line-subtle bg-surface-2 px-2 py-1.5 text-left text-xs text-ink-secondary transition-colors duration-fast hover:border-line hover:bg-surface-3 hover:text-ink disabled:opacity-50"
                  >
                    <Sparkles className="mt-0.5 size-3 shrink-0 text-ink-tertiary" />
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {answers.map((a) => (
          <AnswerBlock key={a.id} answer={a} caseId={caseId} />
        ))}

        <RetrievalStages active={ask.pending} />

        {errorText && (
          <p className="rounded-sm border border-status-critical/30 bg-status-critical/[0.06] px-2 py-1.5 text-2xs leading-relaxed text-status-critical">
            {errorText}
          </p>
        )}
      </div>

      <form
        className="flex items-center gap-1.5 border-t border-line-subtle p-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit(question);
        }}
      >
        <label htmlFor="copilot-input" className="sr-only">
          Ask the case copilot a question
        </label>
        <Input
          id="copilot-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={
            docsSatisfied
              ? `${modeSpec.label}…`
              : `Select ${needs} document${needs === 1 ? "" : "s"} first`
          }
          disabled={!docsSatisfied || ask.pending}
          data-cursor-native="true"
        />
        <Button
          type="submit"
          size="icon"
          variant="primary"
          aria-label="Send question"
          disabled={!question.trim() || !docsSatisfied || ask.pending}
        >
          <ArrowUp />
        </Button>
      </form>
    </section>
  );
}

/* ------------------------------------------------------------- answer ---- */

function AnswerBlock({ answer, caseId }: { answer: AskResponseDto; caseId: string }) {
  const [showWhy, setShowWhy] = React.useState(false);
  const refused = answer.answerType !== "grounded";

  return (
    <div className="space-y-2">
      <p className="rounded-sm bg-surface-3 px-2 py-1.5 text-xs text-ink">
        {answer.question}
      </p>

      {refused ? (
        <div className="rounded-sm border border-status-elevated/30 bg-status-elevated/[0.06] p-2.5">
          <p className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-[0.06em] text-status-elevated">
            <ShieldAlert className="size-3" />
            No grounded answer
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
            {answer.answer}
          </p>
        </div>
      ) : (
        <ProgressiveReveal stages={3} className="space-y-2">
          {/* Evidence first, then the claim that rests on it. The order the
              reader meets them in is the order they were derived in — showing
              the answer first invites trusting it and checking afterwards,
              which is the habit this product exists to break. */}
          <Stage step={0} className="flex flex-wrap gap-1">
            {answer.citations.map((c, i) => (
              <CitationChip
                key={c.id}
                caseId={caseId}
                index={i + 1}
                citation={{
                  id: c.id,
                  documentId: c.documentId,
                  documentName: c.documentName,
                  page: c.page,
                  bbox: c.bbox ?? { x: 0, y: 0, w: 0, h: 0 },
                  quote: c.quote,
                  relevance: c.relevance,
                }}
              />
            ))}
          </Stage>

          <Stage step={1}>
            <p className="text-xs leading-relaxed text-ink-secondary">{answer.answer}</p>
          </Stage>

          <Stage step={2} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-mono text-2xs text-ink-tertiary">
              <Quote className="size-2.5" />
              {answer.citations.length} citation
              {answer.citations.length === 1 ? "" : "s"}
            </span>
            <span
              className={cn(
                "font-mono text-2xs tabular",
                answer.confidence >= 0.7
                  ? "text-status-stable"
                  : answer.confidence >= 0.4
                    ? "text-status-elevated"
                    : "text-status-critical",
              )}
            >
              confidence {answer.confidence.toFixed(2)}
            </span>
          </Stage>
        </ProgressiveReveal>
      )}

      {answer.safety.contextFlags.length > 0 && (
        <p className="rounded-sm border border-status-elevated/30 bg-status-elevated/[0.06] px-2 py-1.5 text-2xs leading-relaxed text-status-elevated">
          Instruction-like text was found inside {answer.safety.contextFlags.length}{" "}
          evidence block(s). It was neutralised and reported as content, not followed.
        </p>
      )}

      <button
        type="button"
        onClick={() => setShowWhy((v) => !v)}
        aria-expanded={showWhy}
        className="inline-flex items-center gap-1 font-mono text-2xs text-ink-tertiary transition-colors hover:text-accent"
      >
        Why this answer?
        <ChevronDown className={cn("size-3 transition-transform", showWhy && "rotate-180")} />
      </button>

      {showWhy && <WhyThisAnswer answer={answer} />}
    </div>
  );
}

/** The full retrieval audit trail behind an answer (docs/10 §"Why this answer"). */
export function WhyThisAnswer({ answer }: { answer: AskResponseDto }) {
  const { retrieval } = answer;
  const maxScore = Math.max(...retrieval.trace.map((t) => t.score), 0.0001);

  return (
    <div className="space-y-2.5 rounded-sm border border-line-subtle bg-surface-2 p-2.5">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
        {[
          ["Searched for", retrieval.normalisedQuery || retrieval.query],
          ["Retrieval mode", retrieval.mode],
          ["Candidates searched", String(retrieval.candidateCount)],
          ["Above threshold", `${retrieval.returnedCount} (≥ ${retrieval.threshold})`],
          ["Embedding model", retrieval.embeddingModel],
          ["Generator", `${answer.generator} · ${answer.modelId}`],
          ["Latency", `${answer.durationMs} ms`],
          ["Context", `${answer.safety.contextChars} chars`],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="label-micro">{k}</dt>
            <dd className="truncate font-mono text-2xs text-ink-secondary" title={v}>
              {v}
            </dd>
          </div>
        ))}
      </dl>

      <div className="border-t border-line-subtle pt-2">
        <p className="label-micro mb-1.5">Ranked evidence</p>
        <ul className="space-y-1.5">
          {retrieval.trace.map((row) => (
            <li key={row.chunkId} className="rounded-xs bg-surface-1 p-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-2xs text-ink-tertiary">
                  #{row.rank} {row.documentName} p.{row.page ?? 1}
                </span>
                <span className="shrink-0 font-mono text-2xs tabular text-accent">
                  {row.score.toFixed(3)}
                </span>
              </div>
              <div className="mt-1 h-0.5 w-full overflow-hidden rounded-full bg-surface-3">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${(row.score / maxScore) * 100}%` }}
                />
              </div>
              <p className="mt-1 flex gap-2 font-mono text-[9px] text-ink-tertiary">
                <span>dense {row.dense.toFixed(3)}</span>
                <span>lexical {row.lexical.toFixed(2)}</span>
                <span>rrf {row.fused.toFixed(4)}</span>
                <span>{row.tokens} tok</span>
              </p>
              <p className="mt-1 line-clamp-2 text-2xs leading-relaxed text-ink-tertiary">
                {row.preview}
              </p>
            </li>
          ))}
        </ul>
      </div>

      <p className="border-t border-line-subtle pt-2 text-2xs leading-relaxed text-ink-tertiary">
        Every sentence above was checked against its cited chunk before being
        returned. Sentences that could not be traced were discarded rather than
        shown unsupported.
      </p>
    </div>
  );
}
