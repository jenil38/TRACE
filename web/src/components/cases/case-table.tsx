"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpDown, Filter, Search, X } from "lucide-react";
import type { CaseSummary, RiskBand } from "@/types";
import {
  ESCALATION_LABEL,
  formatMoney,
  relativeTime,
  slaHeadroom,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/data/panel";
import { Button } from "@/components/primitives/button";
import { Chip } from "@/components/primitives/badge";
import { Input, Segmented } from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { RiskPill, StatePill } from "@/components/state/indicators";
import { EmptyState } from "@/components/feedback/states";

type SortKey = "risk" | "sla" | "value" | "updated";

/**
 * Dense case table. On mobile the same data renders as cards — a horizontally
 * scrolling table on a phone is a failure, not a responsive strategy.
 */
export function CaseTable({
  cases,
  title = "Cases",
  eyebrow,
  limit,
  showFilters = false,
}: {
  cases: CaseSummary[];
  title?: string;
  eyebrow?: string;
  limit?: number;
  showFilters?: boolean;
}) {
  const [query, setQuery] = React.useState("");
  const [band, setBand] = React.useState<"ALL" | RiskBand>("ALL");
  const [sort, setSort] = React.useState<SortKey>("risk");

  const filtered = React.useMemo(() => {
    let out = cases.filter(
      (c) => !["CLOSED", "WITHDRAWN"].includes(c.state) || showFilters,
    );
    if (query) {
      const q = query.toLowerCase();
      out = out.filter(
        (c) =>
          c.caseNumber.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          c.assignee?.name.toLowerCase().includes(q),
      );
    }
    if (band !== "ALL") out = out.filter((c) => c.riskBand === band);

    const sorted = [...out].sort((a, b) => {
      switch (sort) {
        case "sla":
          // unscheduled cases sort last rather than throwing on a null date
          return (
            (a.slaDueAt ? new Date(a.slaDueAt).getTime() : Infinity) -
            (b.slaDueAt ? new Date(b.slaDueAt).getTime() : Infinity)
          );
        case "value":
          return b.claimValue - a.claimValue;
        case "updated":
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        default:
          return (b.riskScore ?? -1) - (a.riskScore ?? -1);
      }
    });
    return limit ? sorted.slice(0, limit) : sorted;
  }, [cases, query, band, sort, limit, showFilters]);

  const activeFilters = (query ? 1 : 0) + (band !== "ALL" ? 1 : 0);

  return (
    <Panel
      eyebrow={eyebrow}
      title={title}
      flush
      actions={
        <Segmented
          label="Sort cases"
          size="xs"
          value={sort}
          onChange={setSort}
          options={[
            { value: "risk", label: "Risk" },
            { value: "sla", label: "SLA" },
            { value: "value", label: "Value" },
            { value: "updated", label: "Updated" },
          ]}
        />
      }
    >
      {showFilters && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line-subtle px-3.5 py-2.5">
          <div className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-tertiary" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by case number, title or analyst…"
              aria-label="Filter cases"
              className="pl-8"
            />
          </div>
          <Segmented
            label="Filter by risk band"
            size="xs"
            value={band}
            onChange={setBand}
            options={[
              { value: "ALL", label: "All" },
              { value: "CRITICAL", label: "Critical" },
              { value: "HIGH", label: "High" },
              { value: "ELEVATED", label: "Elevated" },
            ]}
          />
          {activeFilters > 0 && (
            <Button size="xs" variant="ghost" onClick={() => { setQuery(""); setBand("ALL"); }}>
              <X />
              Clear
            </Button>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        activeFilters > 0 ? (
          <EmptyState
            icon={Filter}
            title="No cases match these filters"
            description={`Filtering by ${band !== "ALL" ? `risk band ${band}` : ""}${
              query && band !== "ALL" ? " and " : ""
            }${query ? `"${query}"` : ""}.`}
            action={
              <Button size="sm" variant="secondary" onClick={() => { setQuery(""); setBand("ALL"); }}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={ArrowUpDown}
            title="No open cases"
            description="Nothing is currently assigned to this view."
          />
        )
      ) : (
        <>
          {/* desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-line-subtle">
                  {["Case", "Risk", "State", "Evidence", "Value", "SLA", "Analyst"].map(
                    (h) => (
                      <th
                        key={h}
                        scope="col"
                        className="label-micro whitespace-nowrap px-3 py-2 font-medium"
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <CaseRow key={c.id} c={c} />
                ))}
              </tbody>
            </table>
          </div>

          {/* mobile cards */}
          <ul className="divide-y divide-line-subtle md:hidden">
            {filtered.map((c) => (
              <li key={c.id}>
                <CaseCard c={c} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

function CaseRow({ c }: { c: CaseSummary }) {
  const sla = c.slaDueAt ? slaHeadroom(c.slaDueAt, new Date()) : null;
  return (
    <tr className="group border-b border-line-subtle transition-colors duration-fast last:border-0 hover:bg-surface-3/60">
      <td className="px-3 py-2">
        <Link href={`/cases/${c.id}`} className="block min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="font-mono text-xs text-ink">{c.caseNumber}</span>
            {c.escalationReasons.length > 0 && (
              <Tooltip
                content={
                  <span className="block space-y-0.5">
                    <span className="block font-medium">Escalation reasons</span>
                    {c.escalationReasons.map((r) => (
                      <span key={r} className="block font-mono text-2xs">
                        {ESCALATION_LABEL[r]}
                      </span>
                    ))}
                  </span>
                }
              >
                <AlertTriangle className="size-3 text-status-elevated" />
              </Tooltip>
            )}
          </span>
          <span className="mt-0.5 block max-w-[22rem] truncate text-xs text-ink-secondary transition-colors group-hover:text-ink">
            {c.title}
          </span>
        </Link>
      </td>
      <td className="px-3 py-2">
        {c.riskBand && c.riskScore !== null ? (
          <RiskPill band={c.riskBand} score={c.riskScore} size="xs" />
        ) : (
          <span className="font-mono text-2xs text-ink-disabled">unscored</span>
        )}
      </td>
      <td className="px-3 py-2">
        <StatePill state={c.state} />
      </td>
      <td className="px-3 py-2">
        <span className="flex items-center gap-1.5 font-mono text-2xs tabular text-ink-tertiary">
          <span className="text-ink-secondary">{c.counts.documents ?? 0}</span>
          {(c.counts.documentsFailed ?? 0) > 0 && (
            <Tooltip content={`${c.counts.documentsFailed ?? 0} failed ingestion`}>
              <span className="text-status-critical">
                {c.counts.documentsFailed}✕
              </span>
            </Tooltip>
          )}
          {(c.counts.contradictionsOpen ?? 0) > 0 && (
            <Tooltip content={`${c.counts.contradictionsOpen ?? 0} open contradictions`}>
              <span className="text-status-elevated">
                {c.counts.contradictionsOpen}⚠
              </span>
            </Tooltip>
          )}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs tabular text-ink-secondary">
        {formatMoney(c.claimValue, c.currency)}
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        <span
          className={cn(
            "font-mono text-2xs tabular",
            sla?.breached
              ? "text-status-critical"
              : sla?.atRisk
                ? "text-status-elevated"
                : "text-ink-tertiary",
          )}
        >
          {sla?.label ?? "—"}
        </span>
      </td>
      <td className="px-3 py-2">
        {c.assignee ? (
          <Tooltip content={`${c.assignee.name} · ${c.assignee.role}`}>
            <span className="inline-flex size-5 items-center justify-center rounded-xs bg-surface-4 font-mono text-[9px] font-semibold text-ink-secondary">
              {c.assignee.initials}
            </span>
          </Tooltip>
        ) : (
          <span className="font-mono text-2xs text-ink-disabled">—</span>
        )}
      </td>
    </tr>
  );
}

function CaseCard({ c }: { c: CaseSummary }) {
  const sla = c.slaDueAt ? slaHeadroom(c.slaDueAt, new Date()) : null;
  return (
    <Link href={`/cases/${c.id}`} className="block space-y-2 px-3.5 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-2xs text-ink-tertiary">{c.caseNumber}</p>
          <p className="mt-0.5 text-sm leading-snug text-ink">{c.title}</p>
        </div>
        {c.riskBand && c.riskScore !== null ? (
          <RiskPill band={c.riskBand} score={c.riskScore} size="xs" />
        ) : (
          <span className="font-mono text-2xs text-ink-disabled">unscored</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <StatePill state={c.state} />
        <Chip mono>{formatMoney(c.claimValue, c.currency)}</Chip>
        {sla && (
          <Chip mono className={sla.breached ? "text-status-critical" : undefined}>
            {sla.label}
          </Chip>
        )}
        <Chip mono>{c.counts.documents ?? 0} docs</Chip>
      </div>
      <p className="font-mono text-2xs text-ink-tertiary">
        {c.assignee?.name ?? "Unassigned"} · updated {relativeTime(c.updatedAt, new Date())}
      </p>
    </Link>
  );
}
