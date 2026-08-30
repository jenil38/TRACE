"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  CircleSlash,
  Equal,
  FileSearch,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  ScrollText,
  ShieldQuestion,
  Sparkles,
  TriangleAlert,
  UserCheck,
} from "lucide-react";
import {
  api,
  type Agreement,
  type DecisionKind,
  type RecommendationDto,
  type RecommendationDriverDto,
  type RecommendedAction,
  type ReviewDecisionDto,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatMoneyExact, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/primitives/badge";
import { Button } from "@/components/primitives/button";
import { Field, Input, Separator, Textarea } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { useToast } from "@/components/primitives/toast";
import { Panel } from "@/components/data/panel";
import { ConfidenceBar } from "@/components/state/indicators";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/feedback/states";
import { useCaseData } from "@/components/case/case-data";
import { useAction, useResource } from "@/hooks/use-resource";
import { field } from "@/components/field/field-store";

/* ---------------------------------------------------------------- labels -- */

const ACTION_LABEL: Record<RecommendedAction, string> = {
  APPROVE: "Approve",
  PARTIALLY_APPROVE: "Approve in part",
  DENY: "Deny",
  REQUEST_EVIDENCE: "Request evidence",
  REFER: "Refer to investigation",
};

const ACTION_TONE: Record<RecommendedAction, "stable" | "elevated" | "critical" | "info"> = {
  APPROVE: "stable",
  PARTIALLY_APPROVE: "elevated",
  DENY: "critical",
  REQUEST_EVIDENCE: "info",
  REFER: "elevated",
};

const AGREEMENT_META: Record<
  Agreement,
  { label: string; tone: "stable" | "elevated" | "critical"; icon: typeof Equal; hint: string }
> = {
  ACCEPTED: {
    label: "Accepted",
    tone: "stable",
    icon: Equal,
    hint: "The reviewer took the recommended action unchanged.",
  },
  MODIFIED: {
    label: "Modified",
    tone: "elevated",
    icon: Pencil,
    hint: "Same action, different settlement value.",
  },
  OVERTURNED: {
    label: "Overturned",
    tone: "critical",
    icon: CircleSlash,
    hint: "The reviewer chose a different action from the one recommended.",
  },
};

/** The evidence a reviewer can ask for. Free text would make the request
 *  unanalysable — the gap engine matches on these codes. */
const EVIDENCE_OPTIONS = [
  { code: "PROOF_OF_OWNERSHIP", label: "Proof of ownership" },
  { code: "REPAIR_INVOICE", label: "Repair invoice" },
  { code: "POLICE_REPORT", label: "Police report" },
  { code: "PHOTOGRAPHS", label: "Damage photographs" },
  { code: "WITNESS_STATEMENT", label: "Witness statement" },
  { code: "SERVICE_HISTORY", label: "Service history" },
  { code: "MEDICAL_REPORT", label: "Medical report" },
];

/* ------------------------------------------------------------ workbench --- */

export function DecisionWorkbench() {
  const { caseId, detail, reload: reloadCase } = useCaseData();
  const { can } = useAuth();

  const recommendation = useResource(() => api.recommendation(caseId), [caseId]);
  const history = useResource(() => api.decisions(caseId), [caseId]);

  // Time-on-task is measured, not asked for: a decision recorded in four
  // seconds and one recorded in four minutes are different evidence about how
  // much the recommendation was actually interrogated.
  const startedAt = React.useRef(Date.now());
  React.useEffect(() => {
    startedAt.current = Date.now();
  }, [caseId]);

  const [inspected, setInspected] = React.useState<string[]>([]);

  const refresh = useAction(() => api.recommendation(caseId, true), {
    onSuccess: (next) => recommendation.setData(next),
  });

  const closed = detail?.state === "CLOSED" || detail?.state === "WITHDRAWN";

  if (recommendation.error) {
    return (
      <div className="p-4">
        <ErrorState
          title="Could not build a recommendation"
          description={recommendation.error.message}
          onRetry={recommendation.reload}
          stillWorks="The evidence, findings and contradictions tabs are unaffected."
        />
      </div>
    );
  }

  if (recommendation.initial) {
    return (
      <div className="grid gap-3 p-4 lg:grid-cols-2">
        <SkeletonRows rows={6} height="h-16" />
        <SkeletonRows rows={6} height="h-16" />
      </div>
    );
  }

  const rec = recommendation.data!;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="grid min-h-0 flex-1 gap-3 p-3 lg:grid-cols-2 lg:p-4">
        <RecommendationSide
          rec={rec}
          inspected={inspected}
          onToggleInspected={(id) =>
            setInspected((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
            )
          }
          onRefresh={() => refresh.run()}
          refreshing={refresh.pending}
        />

        <DecisionSide
          caseId={caseId}
          rec={rec}
          inspected={inspected}
          claimValue={detail?.claimValue ?? null}
          startedAt={startedAt}
          canAct={can("review:act") && !closed}
          closed={closed}
          onDecided={() => {
            history.reload();
            reloadCase();
            setInspected([]);
            startedAt.current = Date.now();
          }}
        />
      </div>

      <div className="px-3 pb-4 lg:px-4">
        <DecisionHistory
          decisions={history.data ?? []}
          loading={history.initial}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------- ai side ---------- */

function RecommendationSide({
  rec,
  inspected,
  onToggleInspected,
  onRefresh,
  refreshing,
}: {
  rec: RecommendationDto;
  inspected: string[];
  onToggleInspected: (citationId: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const risks = rec.drivers.filter((d) => d.weight > 0);
  const supports = rec.drivers.filter((d) => d.weight < 0);

  return (
    <Panel
      eyebrow="System proposal"
      title="AI recommendation"
      description={`${rec.modelId} · prompt ${rec.promptVersion}`}
      actions={
        <Tooltip content="Recompute from the case's current evidence">
          <Button
            size="xs"
            variant="ghost"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Recompute recommendation"
          >
            <RefreshCw className={cn(refreshing && "animate-spin")} />
            Recompute
          </Button>
        </Tooltip>
      }
      className="min-h-0"
      bodyClassName="space-y-4 overflow-y-auto"
    >
      <header className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={ACTION_TONE[rec.action]} className="text-xs">
            <Sparkles className="size-3" />
            {ACTION_LABEL[rec.action]}
          </Badge>
          {rec.suggestedValue !== null && (
            <span className="font-mono text-xs tabular text-ink-secondary">
              suggested {formatMoneyExact(rec.suggestedValue)}
            </span>
          )}
          <span className="ml-auto font-mono text-2xs text-ink-tertiary">
            generated {relativeTime(rec.generatedAt, new Date())}
          </span>
        </div>

        <h3 className="text-sm font-medium leading-snug text-ink">{rec.headline}</h3>
        <p className="text-xs leading-relaxed text-ink-secondary text-pretty">
          {rec.rationale}
        </p>

        <ConfidenceBar value={rec.confidence} showThresholds={false} />
      </header>

      <Separator />

      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h4 className="label-micro">Why this action</h4>
          <span className="font-mono text-2xs text-ink-tertiary">
            {rec.drivers.length} signal{rec.drivers.length === 1 ? "" : "s"}
          </span>
        </div>

        {rec.drivers.length === 0 ? (
          <p className="rounded-sm border border-line-subtle bg-surface-2 px-2.5 py-2 text-xs text-ink-tertiary">
            No signal crossed its threshold. The action below is the default for a
            case with nothing adverse recorded, not a positive assessment.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {[...risks, ...supports].map((d) => (
              <li key={d.key}>
                <DriverRow driver={d} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <Separator />

      <section className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h4 className="label-micro">Evidence cited</h4>
          <span className="font-mono text-2xs text-ink-tertiary">
            {inspected.length}/{rec.evidence.length} opened
          </span>
        </div>

        {rec.evidence.length === 0 ? (
          <p className="rounded-sm border border-status-elevated/30 bg-status-elevated/[0.06] px-2.5 py-2 text-xs leading-relaxed text-ink-secondary">
            <TriangleAlert className="mr-1.5 inline size-3.5 -translate-y-px text-status-elevated" />
            This recommendation has no citations. Treat it as a prompt to look, not
            as a finding.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {rec.evidence.map((e) => {
              const seen = inspected.includes(e.citationId);
              return (
                <li key={e.citationId}>
                  <button
                    type="button"
                    onClick={() => onToggleInspected(e.citationId)}
                    aria-pressed={seen}
                    className={cn(
                      "group block w-full rounded-sm border px-2.5 py-2 text-left transition-colors duration-fast",
                      seen
                        ? "border-accent/40 bg-accent/[0.06]"
                        : "border-line-subtle bg-surface-2 hover:border-line hover:bg-surface-3",
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "flex size-3.5 shrink-0 items-center justify-center rounded-xs border",
                          seen
                            ? "border-accent bg-accent text-accent-contrast"
                            : "border-line-strong",
                        )}
                        aria-hidden
                      >
                        {seen && <Check className="size-2.5" />}
                      </span>
                      <span className="truncate font-mono text-2xs text-ink-tertiary">
                        {e.documentName} · p{e.page}
                      </span>
                    </span>
                    <span className="mt-1 block line-clamp-3 text-xs leading-relaxed text-ink-secondary">
                      “{e.quote}”
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-2xs leading-relaxed text-ink-tertiary">
          Ticking a citation records that it was opened during this review. It is
          stored with the decision so a later audit can distinguish a checked
          approval from a rubber stamp.
        </p>
      </section>
    </Panel>
  );
}

function DriverRow({ driver }: { driver: RecommendationDriverDto }) {
  const risk = driver.weight > 0;
  const magnitude = Math.min(1, Math.abs(driver.weight) / 0.5);

  return (
    <div className="rounded-sm border border-line-subtle bg-surface-2 px-2.5 py-2">
      <div className="flex items-start gap-2">
        <span
          className={cn(
            "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-xs",
            risk
              ? "bg-status-critical/15 text-status-critical"
              : "bg-status-stable/15 text-status-stable",
          )}
          aria-hidden
        >
          {risk ? <Plus className="size-2.5" /> : <Minus className="size-2.5" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate text-xs font-medium text-ink">{driver.label}</p>
            <Tooltip
              content={
                risk
                  ? "Pushes toward denial or referral"
                  : "Pushes toward approval"
              }
            >
              <span
                className={cn(
                  "shrink-0 font-mono text-2xs tabular",
                  risk ? "text-status-critical" : "text-status-stable",
                )}
              >
                {driver.weight > 0 ? "+" : ""}
                {driver.weight.toFixed(2)}
              </span>
            </Tooltip>
          </div>
          <p className="mt-0.5 text-2xs leading-relaxed text-ink-secondary">
            {driver.detail}
          </p>
          <div className="mt-1.5 h-[3px] w-full overflow-hidden rounded-full bg-surface-4">
            <div
              className={cn(
                "h-full rounded-full",
                risk ? "bg-status-critical/70" : "bg-status-stable/70",
              )}
              style={{ width: `${magnitude * 100}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/* --------------------------------------------------- human side ----------- */

const DECISIONS: {
  value: DecisionKind;
  label: string;
  icon: typeof Check;
  hint: string;
}[] = [
  { value: "APPROVE", label: "Agree", icon: Check, hint: "Take the recommended action as it stands." },
  { value: "MODIFY", label: "Modify", icon: Pencil, hint: "Adjust the action or the settlement value." },
  { value: "REJECT", label: "Reject", icon: Ban, hint: "Reach a different conclusion." },
  {
    value: "REQUEST_EVIDENCE",
    label: "Request evidence",
    icon: FileSearch,
    hint: "Block the case until the named documents arrive.",
  },
];

function DecisionSide({
  caseId,
  rec,
  inspected,
  claimValue,
  startedAt,
  canAct,
  closed,
  onDecided,
}: {
  caseId: string;
  rec: RecommendationDto;
  inspected: string[];
  claimValue: number | null;
  startedAt: React.MutableRefObject<number>;
  canAct: boolean;
  closed: boolean;
  onDecided: () => void;
}) {
  const { toast } = useToast();
  const { user } = useAuth();

  const [decision, setDecision] = React.useState<DecisionKind>("APPROVE");
  const [finalAction, setFinalAction] = React.useState<RecommendedAction>(rec.action);
  const [finalValue, setFinalValue] = React.useState<string>("");
  const [note, setNote] = React.useState("");
  const [requested, setRequested] = React.useState<string[]>([]);

  // Agreeing means agreeing: the action follows the recommendation and cannot
  // be edited, so "Agree" can never be filed against a different outcome.
  React.useEffect(() => {
    if (decision === "APPROVE") setFinalAction(rec.action);
    if (decision === "REQUEST_EVIDENCE") setFinalAction("REQUEST_EVIDENCE");
  }, [decision, rec.action]);

  const parsedValue = finalValue.trim() === "" ? null : Number(finalValue);
  const valueInvalid =
    parsedValue !== null && (!Number.isFinite(parsedValue) || parsedValue < 0);

  const overAuthority =
    parsedValue !== null &&
    user !== null &&
    user !== undefined &&
    parsedValue > user.authorityLimit;

  // Mirrors the server's `min_length=10` so the reviewer is told before the
  // round trip, not after it.
  const noteTooShort = note.trim().length < 10;

  const projectedAgreement: Agreement =
    finalAction !== rec.action
      ? "OVERTURNED"
      : parsedValue !== null && parsedValue !== rec.suggestedValue
        ? "MODIFIED"
        : "ACCEPTED";

  const submit = useAction(
    () =>
      api.submitDecision(caseId, {
        decision,
        finalAction: decision === "APPROVE" ? undefined : finalAction,
        finalValue: parsedValue,
        note: note.trim(),
        requestedEvidence: decision === "REQUEST_EVIDENCE" ? requested : [],
        inspectedCitations: inspected,
        durationSeconds: Math.max(
          1,
          Math.round((Date.now() - startedAt.current) / 1000),
        ),
      }),
    {
      onSuccess: (result) => {
        // The environment calms: drift halves and the coherence drops. It is the
        // only signal in the product that means "this case is at rest".
        field.signal({ kind: "settled" });
        toast({
          tone: result.agreement === "ACCEPTED" ? "success" : "info",
          title: `Decision recorded · ${AGREEMENT_META[result.agreement].label}`,
          description: `${ACTION_LABEL[result.finalAction]} — written to the case ledger.`,
        });
        setNote("");
        setFinalValue("");
        setRequested([]);
        onDecided();
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Decision refused", description: e.message }),
    },
  );

  if (!canAct) {
    return (
      <Panel eyebrow="Your decision" title="Human decision" className="min-h-0" flush>
        <EmptyState
          icon={ShieldQuestion}
          title={closed ? "This case is closed" : "Decision requires review:act"}
          description={
            closed
              ? "A closed case is immutable. The recommendation and the decision history remain readable."
              : "Analysts can inspect the recommendation and its evidence, but only reviewers and admins record the decision."
          }
          action={
            <Button asChild size="sm" variant="secondary">
              <Link href={`/cases/${caseId}/contradictions`}>Inspect the evidence</Link>
            </Button>
          }
        />
      </Panel>
    );
  }

  const blocked = noteTooShort || valueInvalid || overAuthority || submit.pending;

  return (
    <Panel
      eyebrow="Your decision"
      title="Human decision"
      description={user ? `Acting as ${user.name} · ${user.role.toLowerCase()}` : undefined}
      className="min-h-0"
      bodyClassName="space-y-4 overflow-y-auto"
    >
      <fieldset className="space-y-2">
        <legend className="label-micro mb-2">Response to the recommendation</legend>
        <div
          role="radiogroup"
          aria-label="Response to the recommendation"
          className="grid grid-cols-2 gap-1.5"
        >
          {DECISIONS.map((d) => {
            const active = decision === d.value;
            return (
              <button
                key={d.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setDecision(d.value)}
                className={cn(
                  "rounded-sm border px-2.5 py-2 text-left transition-colors duration-fast",
                  active
                    ? "border-accent/50 bg-accent/[0.08]"
                    : "border-line-subtle bg-surface-2 hover:border-line hover:bg-surface-3",
                )}
              >
                <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
                  <d.icon
                    className={cn("size-3.5", active ? "text-accent" : "text-ink-tertiary")}
                  />
                  {d.label}
                </span>
                <span className="mt-0.5 block text-2xs leading-relaxed text-ink-tertiary">
                  {d.hint}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {decision !== "APPROVE" && decision !== "REQUEST_EVIDENCE" && (
        <div className="space-y-1.5">
          <span className="label-micro" id="final-action-label">
            Final action
          </span>
          <div
            role="radiogroup"
            aria-labelledby="final-action-label"
            className="flex flex-wrap gap-1.5"
          >
            {(Object.keys(ACTION_LABEL) as RecommendedAction[]).map((a) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={finalAction === a}
                onClick={() => setFinalAction(a)}
                className={cn(
                  "rounded-xs border px-2 py-1 text-xs transition-colors duration-fast",
                  finalAction === a
                    ? "border-accent/50 bg-accent/[0.08] text-ink"
                    : "border-line bg-surface-2 text-ink-secondary hover:text-ink",
                )}
              >
                {ACTION_LABEL[a]}
                {a === rec.action && (
                  <span className="ml-1.5 font-mono text-2xs text-ink-tertiary">
                    recommended
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {decision === "REQUEST_EVIDENCE" && (
        <fieldset className="space-y-1.5">
          <legend className="label-micro mb-1.5">Evidence required</legend>
          <div className="flex flex-wrap gap-1.5">
            {EVIDENCE_OPTIONS.map((o) => {
              const on = requested.includes(o.code);
              return (
                <button
                  key={o.code}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() =>
                    setRequested((prev) =>
                      on ? prev.filter((c) => c !== o.code) : [...prev, o.code],
                    )
                  }
                  className={cn(
                    "rounded-xs border px-2 py-1 text-xs transition-colors duration-fast",
                    on
                      ? "border-accent/50 bg-accent/[0.08] text-ink"
                      : "border-line bg-surface-2 text-ink-secondary hover:text-ink",
                  )}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
          <p className="text-2xs text-ink-tertiary">
            The case moves to Blocked and each request is opened as an evidence gap.
          </p>
        </fieldset>
      )}

      {(decision === "MODIFY" || decision === "REJECT") && (
        <Field
          label="Settlement value"
          htmlFor="final-value"
          hint={
            claimValue !== null
              ? `Claimed ${formatMoneyExact(claimValue)}${
                  user ? ` · your authority limit is ${formatMoneyExact(user.authorityLimit)}` : ""
                }`
              : undefined
          }
          error={
            valueInvalid
              ? "Enter a positive amount."
              : overAuthority
                ? "Above your authority limit — the server will refuse this."
                : undefined
          }
        >
          <Input
            mono
            inputMode="decimal"
            placeholder="leave blank to keep the claimed value"
            value={finalValue}
            onChange={(e) => setFinalValue(e.target.value)}
          />
        </Field>
      )}

      <Field
        label="Reasoning"
        htmlFor="decision-note"
        required
        hint="Recorded verbatim in the audit trail and shown to the analyst."
        error={
          note.length > 0 && noteTooShort
            ? "At least 10 characters — the server rejects shorter notes."
            : undefined
        }
      >
        <Textarea
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            projectedAgreement === "ACCEPTED"
              ? "What you checked before agreeing."
              : "Why you departed from the recommendation."
          }
        />
      </Field>

      <div className="rounded-sm border border-line-subtle bg-surface-2 px-2.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="label-micro">Will be recorded as</span>
          <AgreementBadge agreement={projectedAgreement} />
        </div>
        <p className="mt-1.5 text-2xs leading-relaxed text-ink-tertiary">
          Agreement is derived on the server by comparing your action against the
          recommended one — it is not something the client can assert. It is what
          the override rate is computed from.
        </p>
        {inspected.length === 0 && rec.evidence.length > 0 && (
          <p className="mt-1.5 flex items-start gap-1.5 text-2xs leading-relaxed text-status-elevated">
            <AlertTriangle className="mt-px size-3 shrink-0" />
            No citation has been opened. You can still decide; the record will show
            that none was inspected.
          </p>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          size="sm"
          disabled={blocked}
          onClick={() => submit.run()}
        >
          <UserCheck />
          Record decision
        </Button>
        <span className="font-mono text-2xs text-ink-tertiary">
          {noteTooShort ? "reasoning required" : `${note.trim().length} chars`}
        </span>
      </div>
    </Panel>
  );
}

/* --------------------------------------------------------------- history -- */

function AgreementBadge({ agreement }: { agreement: Agreement }) {
  const meta = AGREEMENT_META[agreement];
  return (
    <Tooltip content={meta.hint}>
      <Badge tone={meta.tone}>
        <meta.icon className="size-3" />
        {meta.label}
      </Badge>
    </Tooltip>
  );
}

function DecisionHistory({
  decisions,
  loading,
}: {
  decisions: ReviewDecisionDto[];
  loading: boolean;
}) {
  if (loading) return <SkeletonRows rows={2} height="h-14" />;

  return (
    <Panel
      eyebrow="Immutable"
      title={`Decision history · ${decisions.length}`}
      flush
    >
      {decisions.length === 0 ? (
        <EmptyState
          compact
          icon={ScrollText}
          title="No decision recorded yet"
          description="Every decision, including agreements, is appended here and to the case ledger. Nothing is edited in place."
        />
      ) : (
        <ul className="divide-y divide-line-subtle">
          {decisions.map((d) => (
            <li key={d.id} className="px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <AgreementBadge agreement={d.agreement} />
                <span className="text-xs font-medium text-ink">
                  {ACTION_LABEL[d.finalAction]}
                </span>
                {d.finalValue !== null && (
                  <span className="font-mono text-xs tabular text-ink-secondary">
                    {formatMoneyExact(d.finalValue)}
                  </span>
                )}
                <span className="ml-auto flex items-center gap-2 font-mono text-2xs text-ink-tertiary">
                  {d.reviewer && <span>{d.reviewer.initials}</span>}
                  {d.durationSeconds !== null && <span>{d.durationSeconds}s on task</span>}
                  <span>{formatDateTime(d.decidedAt)}</span>
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">{d.note}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-2xs text-ink-tertiary">
                <span>
                  {d.inspectedCitations.length} citation
                  {d.inspectedCitations.length === 1 ? "" : "s"} inspected
                </span>
                {d.requestedEvidence.length > 0 && (
                  <span className="flex items-center gap-1">
                    <ArrowRight className="size-2.5" />
                    requested {d.requestedEvidence.join(", ").toLowerCase()}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
