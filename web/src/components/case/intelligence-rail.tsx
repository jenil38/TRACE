"use client";

import * as React from "react";
import { CircleSlash, ShieldAlert } from "lucide-react";
import { ESCALATION_LABEL, ESCALATION_RULE, formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/primitives/tooltip";
import { ConfidenceBar, RiskPill } from "@/components/state/indicators";
import { CopilotPanel } from "@/components/case/copilot-panel";
import { useCaseData } from "@/components/case/case-data";
import type { EscalationReason } from "@/types";

const WEIGHTS = {
  evidenceIntegrity: 0.3,
  behavioural: 0.25,
  financial: 0.25,
  policyAlignment: 0.2,
} as const;

const COMPONENT_LABEL = {
  evidenceIntegrity: "Evidence integrity",
  behavioural: "Behavioural signal",
  financial: "Financial exposure",
  policyAlignment: "Policy alignment",
} as const;

export function IntelligenceRail() {
  const { detail: c, findings, contradictions } = useCaseData();
  if (!c) return null;

  const pending = findings.filter((f) => f.status === "PROPOSED").length;
  const lowConfidence = findings.filter((f) => f.confidence < 0.7).length;
  const openContradictions = contradictions.filter((x) => x.status === "OPEN");

  return (
    // Every child is `shrink-0`: this element scrolls, so a section that
    // compresses below its content produces overlap rather than a scrollbar.
    <div className="flex h-full flex-col overflow-y-auto">
      <CopilotPanel />

      <RiskDecomposition
        components={c.riskComponents}
        score={c.riskScore}
        band={c.riskBand}
      />

      <section className="shrink-0 border-b border-line-subtle p-3">
        <h3 className="label-micro mb-2.5">Confidence</h3>
        {c.confidence !== null ? (
          <ConfidenceBar value={c.confidence} />
        ) : (
          <p className="text-xs text-ink-tertiary">No findings scored yet.</p>
        )}
        <dl className="mt-3 space-y-1.5">
          <Row label="Findings" value={String(findings.length)} />
          <Row label="Pending decision" value={String(pending)} />
          <Row
            label="Below review threshold"
            value={String(lowConfidence)}
            tone={lowConfidence > 0 ? "warn" : undefined}
          />
          <Row
            label="Open contradictions"
            value={String(openContradictions.length)}
            tone={
              openContradictions.some((x) => x.severity === "HIGH")
                ? "critical"
                : openContradictions.length
                  ? "warn"
                  : undefined
            }
          />
        </dl>
      </section>

      <ReviewStatus reasons={c.escalationReasons as EscalationReason[]} />

      <section className="shrink-0 border-b border-line-subtle p-3">
        <h3 className="label-micro mb-2.5">Case metadata</h3>
        <dl className="space-y-1.5">
          <Row label="Type" value={c.caseType.replace("_", " ").toLowerCase()} />
          {c.policyNumber && <Row label="Policy" value={c.policyNumber} mono />}
          {c.claimant && <Row label="Claimant" value={c.claimant} />}
          {c.incidentDate && <Row label="Incident" value={formatDate(c.incidentDate)} mono />}
          {c.reportedDate && <Row label="Reported" value={formatDate(c.reportedDate)} mono />}
          <Row label="Claim value" value={formatMoney(c.claimValue, c.currency)} mono />
          {c.openedAt && <Row label="Opened" value={formatDate(c.openedAt)} mono />}
          {c.slaDueAt && <Row label="SLA due" value={formatDateTime(c.slaDueAt)} mono />}
          <Row label="Documents" value={String(c.counts.documents ?? 0)} mono />
          <Row label="Chunks indexed" value={String(c.counts.chunks ?? 0)} mono />
          <Row label="Entities" value={String(c.counts.entities ?? 0)} mono />
        </dl>
        {c.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1 border-t border-line-subtle pt-2.5">
            {c.tags.map((t) => (
              <span
                key={t}
                className="rounded-xs border border-line bg-surface-3 px-1.5 py-0.5 font-mono text-2xs text-ink-tertiary"
              >
                {t}
              </span>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
  tone,
}: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: "warn" | "critical";
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="shrink-0 text-xs text-ink-tertiary">{label}</dt>
      <dd
        className={cn(
          "truncate text-right text-xs",
          mono && "font-mono tabular",
          tone === "critical"
            ? "text-status-critical"
            : tone === "warn"
              ? "text-status-elevated"
              : "text-ink",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * A risk score is never shown without its four components. A single opaque
 * number is exactly the kind of unexplainable output the product exists to
 * eliminate (docs/03 §5).
 */
function RiskDecomposition({
  components,
  score,
  band,
}: {
  components: Record<string, number>;
  score: number | null;
  band: string | null;
}) {
  const entries = (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]).map((k) => ({
    key: k,
    label: COMPONENT_LABEL[k],
    score: components[k] ?? 0,
    weight: WEIGHTS[k],
    contribution: (components[k] ?? 0) * WEIGHTS[k],
  }));

  const dominant = entries.reduce((a, b) => (b.contribution > a.contribution ? b : a));
  const total = entries.reduce((s, e) => s + e.contribution, 0);

  return (
    <section className="shrink-0 border-b border-line-subtle p-3">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="label-micro">Risk decomposition</h3>
        {score !== null && band && (
          <RiskPill band={band as never} score={score} size="xs" />
        )}
      </div>

      <ul className="space-y-2">
        {entries.map((e) => (
          <li key={e.key}>
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={cn(
                  "text-xs",
                  e.key === dominant.key ? "text-ink" : "text-ink-secondary",
                )}
              >
                {e.label}
              </span>
              <span className="shrink-0 font-mono text-2xs tabular text-ink-tertiary">
                {e.score.toFixed(0)}
                <span className="mx-1 opacity-50">×</span>
                {e.weight.toFixed(2)}
                <span className="ml-1.5 text-ink">{e.contribution.toFixed(1)}</span>
              </span>
            </div>
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface-3">
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-base ease-precise",
                  e.score >= 85
                    ? "bg-status-critical"
                    : e.score >= 70
                      ? "bg-status-high"
                      : e.score >= 55
                        ? "bg-status-elevated"
                        : e.score >= 30
                          ? "bg-status-guarded"
                          : "bg-status-stable",
                )}
                style={{ width: `${Math.min(100, e.score)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>

      {score !== null && (
        <p className="mt-2.5 text-2xs leading-relaxed text-ink-tertiary">
          Composite {score} — dominated by{" "}
          <span className="text-ink-secondary">{dominant.label.toLowerCase()}</span> (
          {dominant.contribution.toFixed(1)} of {total.toFixed(1)}).
        </p>
      )}
    </section>
  );
}

function ReviewStatus({ reasons }: { reasons: EscalationReason[] }) {
  if (!reasons || reasons.length === 0) {
    return (
      <section className="shrink-0 border-b border-line-subtle p-3">
        <h3 className="label-micro mb-2">Review status</h3>
        <p className="flex items-center gap-1.5 text-xs text-status-stable">
          <CircleSlash className="size-3.5" />
          No escalation rules fired
        </p>
      </section>
    );
  }

  return (
    <section className="shrink-0 border-b border-line-subtle p-3">
      <h3 className="label-micro mb-2 flex items-center gap-1.5">
        <ShieldAlert className="size-3 text-status-elevated" />
        Review status · {reasons.length} of 7 rules
      </h3>
      <ul className="space-y-1">
        {reasons.map((r) => (
          <li key={r}>
            <Tooltip content={ESCALATION_RULE[r] ?? r} side="left">
              <span className="flex w-full items-center gap-1.5 rounded-xs border border-status-elevated/25 bg-status-elevated/[0.06] px-1.5 py-1 text-2xs text-status-elevated">
                {ESCALATION_LABEL[r] ?? r}
              </span>
            </Tooltip>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-2xs leading-relaxed text-ink-tertiary">
        The queue shows the reviewer exactly why this case escalated — never a
        bare flag.
      </p>
    </section>
  );
}
