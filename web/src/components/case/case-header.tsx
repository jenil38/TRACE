"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  ChevronDown,
  Copy,
  Gavel,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Send,
  UserPlus,
} from "lucide-react";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDateTime, formatMoney, relativeTime, slaHeadroom } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/primitives/controls";
import { Tooltip } from "@/components/primitives/tooltip";
import { useToast } from "@/components/primitives/toast";
import { RiskPill, StatePill } from "@/components/state/indicators";
import { useCaseData } from "@/components/case/case-data";
import { useAction } from "@/hooks/use-resource";
import { useCopy } from "@/hooks";

/**
 * Whole-case status on one line, backed by live data. This is what delivers the
 * design target of "meaningful orientation in under 20 seconds" (docs/02, J1).
 */
export function CaseHeader({
  onToggleLeft,
  onToggleRight,
  leftOpen,
  rightOpen,
}: {
  onToggleLeft: () => void;
  onToggleRight: () => void;
  leftOpen: boolean;
  rightOpen: boolean;
}) {
  const { detail: c, reload, caseId } = useCaseData();
  const { toast } = useToast();
  const { copied, copy } = useCopy();
  const can = useCan();
  const router = useRouter();

  const escalate = useAction(
    () => api.transitionCase(caseId, "IN_REVIEW", "Sent to review by the analyst"),
    {
      onSuccess: () => {
        toast({
          tone: "warning",
          title: "Case sent to review",
          description: "The transition and its reason are now in the ledger.",
        });
        reload();
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Could not send to review", description: e.message }),
    },
  );

  const archive = useAction(() => api.archiveCase(caseId), {
    onSuccess: () => {
      toast({ tone: "info", title: "Case archived" });
      router.push("/cases");
    },
    onError: (e) => toast({ tone: "warning", title: "Archive failed", description: e.message }),
  });

  const reindex = useAction(() => api.reindexCase(caseId), {
    onSuccess: (r) => {
      toast({
        tone: "info",
        title: `Reprocessing ${r?.queued ?? 0} document(s)`,
        description: "Extraction, chunking and embedding will re-run from scratch.",
      });
      reload();
    },
  });

  if (!c) return null;
  const sla = c.slaDueAt ? slaHeadroom(c.slaDueAt, new Date()) : null;
  const canEscalate = ["INTAKE", "ANALYSIS", "BLOCKED"].includes(c.state);

  return (
    <header className="flex min-h-case-header shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-subtle bg-surface-1 px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip content={leftOpen ? "Hide evidence rail ([)" : "Show evidence rail ([)"}>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onToggleLeft}
            aria-label="Toggle evidence rail"
            aria-pressed={leftOpen}
            className="hidden lg:inline-flex"
          >
            <PanelLeft className={cn(!leftOpen && "opacity-50")} />
          </Button>
        </Tooltip>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => copy(c.caseNumber)}
              className="group inline-flex items-center gap-1 rounded-xs font-mono text-xs text-ink-tertiary transition-colors hover:text-ink"
              aria-label={`Copy case number ${c.caseNumber}`}
            >
              {c.caseNumber}
              <Copy className="size-2.5 opacity-0 transition-opacity group-hover:opacity-100" />
              {copied && <span className="text-accent">copied</span>}
            </button>
            <span className="text-ink-disabled" aria-hidden>
              ·
            </span>
            <span className="font-mono text-xs text-ink-tertiary">
              {formatMoney(c.claimValue, c.currency)}
            </span>
          </div>
          <h1 className="truncate text-sm font-medium leading-tight tracking-[-0.005em] text-ink">
            {c.title}
          </h1>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {c.riskScore !== null && c.riskBand && (
          <RiskPill band={c.riskBand} score={c.riskScore} size="md" />
        )}
        <StatePill state={c.state} />
        {c.assignee && (
          <Tooltip content={`Assigned to ${c.assignee.name} · ${c.assignee.role}`}>
            <span className="inline-flex h-6 items-center gap-1.5 rounded-xs border border-line bg-surface-3 pl-0.5 pr-2">
              <span className="flex size-5 items-center justify-center rounded-[2px] bg-surface-4 font-mono text-[9px] font-semibold text-ink-secondary">
                {c.assignee.initials}
              </span>
              <span className="text-xs text-ink-secondary">{c.assignee.name}</span>
            </span>
          </Tooltip>
        )}
        {sla && (
          <Tooltip content={`SLA due ${formatDateTime(c.slaDueAt!)}`}>
            <span
              className={cn(
                "inline-flex h-6 items-center rounded-xs border px-2 font-mono text-2xs tabular",
                sla.breached
                  ? "border-status-critical/40 bg-status-critical/10 text-status-critical"
                  : sla.atRisk
                    ? "border-status-elevated/40 bg-status-elevated/10 text-status-elevated"
                    : "border-line bg-surface-3 text-ink-tertiary",
              )}
            >
              {sla.label}
            </span>
          </Tooltip>
        )}
      </div>

      <div className="flex-1" />

      <div className="flex items-center gap-1.5">
        <Tooltip content={`Last change ${formatDateTime(c.updatedAt)}`}>
          <span className="hidden font-mono text-2xs text-ink-tertiary xl:inline">
            updated {relativeTime(c.updatedAt, new Date())}
          </span>
        </Tooltip>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="secondary" size="sm">
              Actions
              <ChevronDown />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64">
            <MenuItem
              icon={<RefreshCw />}
              label="Reprocess all documents"
              hint={`${c.counts.documents ?? 0} docs`}
              disabled={!can("document:retry")}
              disabledReason="Requires document:retry"
              onClick={() => reindex.run()}
            />
            <MenuItem
              icon={<UserPlus />}
              label="Reassign case"
              disabled={!can("case:assign")}
              disabledReason="Requires a reviewer or admin role"
              onClick={() =>
                toast({
                  tone: "info",
                  title: "Reassignment",
                  description: "Pick an analyst from the case index to reassign.",
                })
              }
            />
            <MenuItem
              icon={<Gavel />}
              label="Record decision"
              disabled={!can("case:decide")}
              disabledReason={
                c.claimValue > 25000
                  ? "Claim value may exceed your authority limit"
                  : "Requires case:decide"
              }
              onClick={() => router.push(`/cases/${caseId}/findings`)}
            />
            <MenuItem
              icon={<Archive />}
              label="Archive case"
              disabled={!can("case:update")}
              disabledReason="Requires case:update"
              onClick={() => archive.run()}
            />
          </PopoverContent>
        </Popover>

        {can("case:escalate") ? (
          <Tooltip
            content={
              canEscalate
                ? "Move this case into the review queue"
                : `A case in ${c.state} cannot be escalated`
            }
          >
            <span className="inline-block">
              <Button
                variant="primary"
                size="sm"
                disabled={!canEscalate || escalate.pending}
                onClick={() => escalate.run()}
              >
                <Send />
                <span className="hidden sm:inline">
                  {escalate.pending ? "Sending…" : "Send to review"}
                </span>
              </Button>
            </span>
          </Tooltip>
        ) : (
          <Tooltip content="Your role cannot escalate cases (requires case:escalate)">
            <span className="inline-block">
              <Button variant="primary" size="sm" disabled>
                <Send />
                <span className="hidden sm:inline">Send to review</span>
              </Button>
            </span>
          </Tooltip>
        )}

        <Tooltip content={rightOpen ? "Hide intelligence rail (])" : "Show intelligence rail (])"}>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onToggleRight}
            aria-label="Toggle intelligence rail"
            aria-pressed={rightOpen}
            className="hidden lg:inline-flex"
          >
            <PanelRight className={cn(!rightOpen && "opacity-50")} />
          </Button>
        </Tooltip>
      </div>
    </header>
  );
}

function MenuItem({
  icon,
  label,
  hint,
  onClick,
  disabled,
  disabledReason,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const button = (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm transition-colors duration-fast",
        disabled
          ? "cursor-not-allowed text-ink-disabled"
          : "text-ink-secondary hover:bg-surface-3 hover:text-ink",
      )}
    >
      <span className="text-ink-tertiary [&_svg]:size-3.5">{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      {hint && <span className="font-mono text-2xs text-ink-tertiary">{hint}</span>}
    </button>
  );

  // A greyed control must say why it is greyed (docs/11 §5).
  return disabled && disabledReason ? (
    <Tooltip content={disabledReason} side="left">
      <span className="block">{button}</span>
    </Tooltip>
  ) : (
    button
  );
}
