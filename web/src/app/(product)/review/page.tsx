"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check, Inbox, RotateCcw, UserPlus } from "lucide-react";
import { api, type ReviewItemDto } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ESCALATION_LABEL, ESCALATION_RULE, relativeTime, slaHeadroom } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Tooltip } from "@/components/primitives/tooltip";
import { useToast } from "@/components/primitives/toast";
import { Panel, SectionHeading } from "@/components/data/panel";
import { PageTransition } from "@/components/motion/primitives";
import { EmptyState, ErrorState, SkeletonRows } from "@/components/feedback/states";
import { useAction, useResource } from "@/hooks/use-resource";
import type { EscalationReason } from "@/types";

export default function ReviewPage() {
  const { can } = useAuth();
  const queue = useResource(() => api.reviewQueue(), []);

  if (!can("review:read")) {
    return (
      <PageTransition className="h-full overflow-y-auto">
        <div className="mx-auto max-w-3xl p-6">
          <Panel flush>
            <EmptyState
              icon={Inbox}
              title="Review queue not available"
              description="Your role does not include review:read. Analysts see escalation reasons on the case itself."
              action={
                <Button asChild size="sm" variant="secondary">
                  <Link href="/cases">Back to cases</Link>
                </Button>
              }
            />
          </Panel>
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[90rem] space-y-4 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Supervision"
          title="Review queue"
          description="Every item states why it escalated. A case never lands here without a reason code from rules R1 to R7."
        />

        {queue.error ? (
          <ErrorState
            title="Could not load the queue"
            description={queue.error.message}
            onRetry={queue.reload}
          />
        ) : queue.initial ? (
          <SkeletonRows rows={5} height="h-24" />
        ) : (queue.data ?? []).length === 0 ? (
          <Panel flush>
            <EmptyState
              icon={Inbox}
              title="Queue clear"
              description="No case currently satisfies any escalation rule."
              coverage="Rules R1–R7 are evaluated after every evidence change"
            />
          </Panel>
        ) : (
          <Panel
            eyebrow="Sorted by SLA headroom"
            title={`Awaiting review · ${queue.data!.length}`}
            flush
          >
            <ul className="divide-y divide-line-subtle">
              {queue.data!.map((item) => (
                <li key={item.id}>
                  <ReviewRow item={item} onChanged={queue.reload} />
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </PageTransition>
  );
}

function ReviewRow({ item, onChanged }: { item: ReviewItemDto; onChanged: () => void }) {
  const { toast } = useToast();
  const { can, user } = useAuth();
  const sla = item.slaDueAt ? slaHeadroom(item.slaDueAt, new Date()) : null;

  const claim = useAction(() => api.claimReview(item.id), {
    onSuccess: () => {
      toast({ tone: "info", title: "Review claimed" });
      onChanged();
    },
    onError: (e) => toast({ tone: "warning", title: "Could not claim", description: e.message }),
  });

  const approve = useAction(
    () => api.approveReview(item.id, "Approved after review"),
    {
      onSuccess: () => {
        toast({
          tone: "success",
          title: "Review approved",
          description: `${item.caseNumber} moved to Ready for decision.`,
        });
        onChanged();
      },
      onError: (e) =>
        toast({ tone: "warning", title: "Approval refused", description: e.message }),
    },
  );

  const back = useAction(
    () => api.returnReview(item.id, "Returned for more evidence"),
    {
      onSuccess: () => {
        toast({ tone: "info", title: "Returned to the analyst" });
        onChanged();
      },
    },
  );

  return (
    <article
      className={cn(
        "px-3.5 py-3",
        sla?.breached && "border-l-2 border-l-status-critical",
        sla && !sla.breached && sla.atRisk && "border-l-2 border-l-status-elevated",
      )}
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-[16rem] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/cases/${item.caseId}`}
              className="font-mono text-xs text-ink-tertiary transition-colors hover:text-accent"
            >
              {item.caseNumber}
            </Link>
            {sla && (
              <span
                className={cn(
                  "font-mono text-2xs tabular",
                  sla.breached
                    ? "text-status-critical"
                    : sla.atRisk
                      ? "text-status-elevated"
                      : "text-ink-tertiary",
                )}
              >
                {sla.label}
              </span>
            )}
            <span className="font-mono text-2xs text-ink-tertiary">
              opened {relativeTime(item.createdAt, new Date())}
            </span>
          </div>
          <h3 className="mt-1 text-sm font-medium leading-snug text-ink">
            {item.caseTitle}
          </h3>
          {item.headline && (
            <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
              {item.headline}
            </p>
          )}

          <ul className="mt-2 flex flex-wrap gap-1">
            {item.reasonCodes.map((r) => (
              <li key={r}>
                <Tooltip content={ESCALATION_RULE[r as EscalationReason] ?? r}>
                  <span className="inline-flex h-5 items-center rounded-xs border border-status-elevated/30 bg-status-elevated/[0.07] px-1.5 text-2xs text-status-elevated">
                    {ESCALATION_LABEL[r as EscalationReason] ?? r}
                  </span>
                </Tooltip>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex w-full shrink-0 flex-col items-stretch gap-1.5 sm:w-auto sm:items-end">
          {can("review:act") ? (
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="primary"
                disabled={approve.pending}
                onClick={() => approve.run()}
              >
                <Check />
                Approve
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={back.pending}
                onClick={() => back.run()}
              >
                <RotateCcw />
                Return
              </Button>
            </div>
          ) : (
            <Tooltip content="Requires review:act — reviewers and admins only">
              <span className="font-mono text-2xs text-ink-disabled">read only</span>
            </Tooltip>
          )}

          <div className="flex items-center justify-between gap-2 sm:justify-end">
            {item.assignedTo ? (
              <span className="font-mono text-2xs text-ink-tertiary">
                {item.assignedTo.initials} · {item.status.toLowerCase()}
              </span>
            ) : (
              can("review:act") && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={claim.pending}
                  onClick={() => claim.run()}
                >
                  <UserPlus />
                  Claim{user ? ` as ${user.initials}` : ""}
                </Button>
              )
            )}
            <Link
              href={`/cases/${item.caseId}/contradictions`}
              className="inline-flex items-center gap-1 text-xs text-accent transition-colors hover:text-accent-hover"
            >
              Inspect
              <ArrowRight className="size-3" />
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
