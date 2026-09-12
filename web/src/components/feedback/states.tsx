"use client";

import * as React from "react";
import { AlertTriangle, Copy, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Skeleton } from "@/components/primitives/controls";
import { useCopy } from "@/hooks";

/**
 * Empty states have four parts: glyph, factual title, one sentence of context,
 * and the single most useful action. "No data" and "no results for your filter"
 * are always distinguished (docs/16 §A2).
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  secondaryAction,
  coverage,
  className,
  compact,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
  secondaryAction?: React.ReactNode;
  /** Reassurance line: an empty state that reports coverage is not absence. */
  coverage?: string;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-2 px-4 py-8" : "gap-3 px-6 py-14",
        className,
      )}
    >
      <span className="flex size-11 items-center justify-center rounded-md border border-line-subtle bg-surface-3">
        <Icon className="size-5 text-ink-tertiary" />
      </span>
      <div className="max-w-sm space-y-1">
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="text-xs leading-relaxed text-ink-secondary text-pretty">
          {description}
        </p>
        {coverage && (
          <p className="pt-1 font-mono text-2xs text-ink-tertiary">{coverage}</p>
        )}
      </div>
      {(action || secondaryAction) && (
        <div className="mt-1 flex items-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

/**
 * Every error carries a trace id with a copy button - the first thing support
 * asks for.
 */
export function ErrorState({
  title = "Something failed to load",
  description,
  traceId = "req_7f3c9a21b4e0",
  onRetry,
  stillWorks,
  className,
  compact,
}: {
  title?: string;
  description: string;
  traceId?: string;
  onRetry?: () => void;
  stillWorks?: string;
  className?: string;
  compact?: boolean;
}) {
  const { copied, copy } = useCopy();

  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-start gap-3 rounded-md border border-status-critical/30 bg-status-critical/[0.06] p-4",
        compact && "p-3",
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-critical" />
        <div className="space-y-1">
          <p className="text-sm font-medium text-ink">{title}</p>
          <p className="text-xs leading-relaxed text-ink-secondary">{description}</p>
          {stillWorks && (
            <p className="text-xs leading-relaxed text-ink-tertiary">{stillWorks}</p>
          )}
        </div>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2">
        {onRetry && (
          <Button size="xs" variant="secondary" onClick={onRetry}>
            <RotateCw />
            Retry
          </Button>
        )}
        <button
          type="button"
          onClick={() => copy(traceId)}
          className="inline-flex items-center gap-1.5 rounded-xs border border-line bg-surface-2 px-1.5 py-1 font-mono text-2xs text-ink-tertiary transition-colors hover:text-ink"
        >
          <Copy className="size-3" />
          {copied ? "copied" : traceId}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- skeletons -- */

/** Skeletons mirror real layout dimensions so the swap causes no layout shift. */
export function SkeletonRows({
  rows = 5,
  height = "h-11",
}: {
  rows?: number;
  height?: string;
}) {
  return (
    <div className="space-y-1.5" aria-busy>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className={cn("w-full rounded-sm", height)} />
      ))}
    </div>
  );
}

export function SkeletonTiles({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-[6.5rem] rounded-md" />
      ))}
    </div>
  );
}

export function SkeletonScene({ label = "Preparing scene" }: { label?: string }) {
  return (
    <div className="relative h-full w-full overflow-hidden rounded-md bg-surface-2">
      <div className="field-grid absolute inset-0 opacity-40" aria-hidden />
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="font-mono text-2xs uppercase tracking-[0.14em] text-ink-tertiary">
          {label}
        </span>
      </div>
    </div>
  );
}
