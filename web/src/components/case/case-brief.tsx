"use client";

import * as React from "react";
import {
  AlertTriangle,
  CircleHelp,
  FileText,
  Gauge,
  Gavel,
  ScrollText,
  ShieldQuestion,
  Sparkles,
} from "lucide-react";
import { api, type BriefSectionDto, type CaseBriefDto } from "@/lib/api";
import { formatDateTime, formatMoneyExact, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/primitives/badge";
import { Panel } from "@/components/data/panel";
import { RiskPill } from "@/components/state/indicators";
import { ErrorState, SkeletonRows } from "@/components/feedback/states";
import { useCaseData } from "@/components/case/case-data";
import { useResource } from "@/hooks/use-resource";

/**
 * The case brief.
 *
 * One page a reviewer could hand to someone else — or defend in a complaint —
 * assembled entirely from stored rows. Nothing here is model-generated, which
 * is why every fact renders with the citation it came from and why an empty
 * section prints its reason instead of disappearing: "no conflict was detected"
 * and "conflicts have not been checked" look identical if the section is simply
 * missing, and they mean very different things.
 */

const SECTION_ICON: Record<string, typeof FileText> = {
  key_facts: Sparkles,
  evidence: FileText,
  conflicts: AlertTriangle,
  missing: ShieldQuestion,
  risk: Gauge,
  policy: ScrollText,
  questions: CircleHelp,
  review: Sparkles,
  decision: Gavel,
};

export function CaseBrief() {
  const { caseId } = useCaseData();
  const brief = useResource(() => api.caseBrief(caseId), [caseId]);

  if (brief.error) {
    return (
      <div className="p-4">
        <ErrorState
          title="Could not assemble the brief"
          description={brief.error.message}
          onRetry={brief.reload}
        />
      </div>
    );
  }
  if (brief.initial || !brief.data) {
    return (
      <div className="space-y-3 p-4">
        <SkeletonRows rows={6} height="h-16" />
      </div>
    );
  }

  const b: CaseBriefDto = brief.data;
  const o = b.overview;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-3 p-4 lg:p-6">
        <Panel eyebrow="Assembled from case records" title="Case brief" flush>
          <div className="space-y-3 p-3.5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-mono text-xs text-ink-tertiary">{b.caseNumber}</span>
              <h2 className="text-md font-medium text-ink">{o.title}</h2>
              {o.riskScore !== null && o.riskBand && (
                <RiskPill score={o.riskScore} band={o.riskBand as never} />
              )}
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
              <Meta label="State" value={o.state} />
              <Meta label="Claimant" value={o.claimant ?? "—"} />
              <Meta
                label="Claimed"
                value={o.claimValue !== null ? formatMoneyExact(o.claimValue) : "—"}
              />
              <Meta label="Policy" value={o.policyNumber ?? "—"} mono />
              <Meta
                label="Evidence"
                value={`${o.documentsReady}/${o.documentsTotal} processed`}
                tone={o.documentsFailed > 0 ? "warn" : undefined}
              />
              {o.documentsFailed > 0 && (
                <Meta
                  label="Failed"
                  value={`${o.documentsFailed} document${o.documentsFailed === 1 ? "" : "s"}`}
                  tone="warn"
                />
              )}
            </dl>

            <p className="border-t border-line-subtle pt-2.5 text-2xs leading-relaxed text-ink-tertiary">
              {b.provenance} Assembled {formatDateTime(b.generatedAt)}.
            </p>
          </div>
        </Panel>

        {b.sections.map((section) => (
          <Section key={section.key} section={section} />
        ))}
      </div>
    </div>
  );
}

function Meta({
  label,
  value,
  mono,
  tone,
}: {
  label: string;
  value: string;
  mono?: boolean;
  tone?: "warn";
}) {
  return (
    <div className="min-w-0">
      <dt className="label-micro">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 truncate text-xs",
          mono && "font-mono",
          tone === "warn" ? "text-signal-warm" : "text-ink",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function Section({ section }: { section: BriefSectionDto }) {
  const Icon = SECTION_ICON[section.key] ?? FileText;

  return (
    <Panel
      eyebrow={`${section.items.length} item${section.items.length === 1 ? "" : "s"}`}
      title={
        <span className="flex items-center gap-2">
          <Icon className="size-3.5 text-ink-tertiary" />
          {section.title}
        </span>
      }
      flush
    >
      {section.items.length === 0 ? (
        <p className="px-3.5 py-3 text-xs leading-relaxed text-ink-tertiary">
          {section.empty}
        </p>
      ) : (
        <ul className="divide-y divide-line-subtle">
          {section.items.map((item, i) => (
            <li key={i} className="px-3.5 py-2.5">
              <Row sectionKey={section.key} item={item} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** One row per section shape. Deliberately explicit rather than a generic
 *  key/value renderer — each of these means something different, and a uniform
 *  table would flatten a contradiction into the same weight as a filename. */
function Row({ sectionKey, item }: { sectionKey: string; item: Record<string, unknown> }) {
  const s = (k: string) => (item[k] as string) ?? "";
  const n = (k: string) => item[k] as number | null;

  switch (sectionKey) {
    case "key_facts": {
      const citations = (item.citations ?? []) as {
        documentName: string;
        page: number;
        quote: string;
      }[];
      return (
        <>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-xs text-ink-tertiary">{s("label")}</span>
            <span className="font-mono text-xs text-ink">{s("value")}</span>
            <span className="ml-auto font-mono text-2xs text-ink-tertiary">
              {formatPercent(Number(item.confidence ?? 0), 0)} confidence
            </span>
          </div>
          {citations.map((c, i) => (
            <p key={i} className="mt-1 text-2xs leading-relaxed text-ink-tertiary">
              <span className="font-mono">
                {c.documentName} · p{c.page}
              </span>{" "}
              — “{c.quote.slice(0, 160)}”
            </p>
          ))}
        </>
      );
    }

    case "evidence":
      return (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={s("status") === "FAILED" ? "critical" : "outline"}>
            {s("status").toLowerCase()}
          </Badge>
          <span className="font-mono text-xs text-ink">{s("filename")}</span>
          {item.docClass ? (
            <span className="text-2xs text-ink-tertiary">{s("docClass")}</span>
          ) : null}
          {item.ocrUsed ? (
            <span className="font-mono text-2xs text-ink-tertiary">
              OCR {n("ocrConfidence") ?? "—"}
            </span>
          ) : null}
          {item.failureMessage ? (
            <p className="w-full text-2xs leading-relaxed text-signal-warm">
              {s("failureCode")} — {s("failureMessage")}
            </p>
          ) : null}
        </div>
      );

    case "conflicts": {
      const sides = (item.sides ?? []) as { label: string; value: string }[];
      return (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={s("severity") === "HIGH" ? "critical" : "elevated"}>
              {s("severity").toLowerCase()}
            </Badge>
            <span className="text-xs text-ink">{s("title")}</span>
            <span className="ml-auto font-mono text-2xs text-ink-tertiary">
              {s("status").toLowerCase()}
            </span>
          </div>
          <ul className="mt-1.5 space-y-0.5">
            {sides.map((side, i) => (
              <li key={i} className="flex gap-2 font-mono text-2xs">
                <span className="min-w-0 flex-1 truncate text-ink-tertiary">
                  {side.label}
                </span>
                <span className="shrink-0 text-signal-warm">{side.value}</span>
              </li>
            ))}
          </ul>
        </>
      );
    }

    case "missing":
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={item.blocksDecision ? "elevated" : "stable"}>
            {s("status").toLowerCase()}
          </Badge>
          <span className="text-xs text-ink">{s("label")}</span>
          {item.blocksDecision ? (
            <span className="font-mono text-2xs text-signal-warm">blocks decision</span>
          ) : null}
          {item.rationale ? (
            <p className="w-full text-2xs leading-relaxed text-ink-tertiary">
              {s("rationale")}
            </p>
          ) : null}
        </div>
      );

    case "risk":
      return (
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-xs text-ink-secondary">
            {s("component")}
          </span>
          <div className="h-1 w-32 overflow-hidden rounded-full bg-surface-3">
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${Math.min(100, Number(item.score ?? 0))}%` }}
            />
          </div>
          <span className="w-10 shrink-0 text-right font-mono text-xs tabular text-ink">
            {n("score") ?? "—"}
          </span>
        </div>
      );

    case "questions":
      return (
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-xs text-ink">{s("question")}</span>
          <span className="ml-auto font-mono text-2xs text-ink-tertiary">
            {s("origin")}
          </span>
        </div>
      );

    case "policy":
      return (
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-xs text-ink">{s("title")}</span>
          <span className="font-mono text-2xs text-ink-tertiary">
            {s("policyKey")} v{s("version")}
          </span>
        </div>
      );

    case "review":
      return (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">{s("action")}</Badge>
            <span className="text-xs text-ink">{s("headline")}</span>
          </div>
          <p className="mt-1 text-2xs leading-relaxed text-ink-tertiary">{s("note")}</p>
        </>
      );

    case "decision":
      return (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={s("agreement") === "ACCEPTED" ? "stable" : "elevated"}>
              {s("agreement").toLowerCase()}
            </Badge>
            <span className="text-xs font-medium text-ink">{s("finalAction")}</span>
            <span className="ml-auto font-mono text-2xs text-ink-tertiary">
              {item.decidedAt ? formatDateTime(s("decidedAt")) : ""}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-ink-secondary">{s("note")}</p>
        </>
      );

    default:
      return <span className="text-xs text-ink-secondary">{JSON.stringify(item)}</span>;
  }
}
