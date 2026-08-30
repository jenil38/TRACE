import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-xs border px-1.5 py-px text-2xs font-medium uppercase tracking-[0.06em] whitespace-nowrap",
  {
    variants: {
      tone: {
        neutral: "border-line bg-surface-3 text-ink-secondary",
        accent: "border-accent/35 bg-accent/12 text-accent",
        critical: "border-status-critical/40 bg-status-critical/12 text-status-critical",
        high: "border-status-high/40 bg-status-high/12 text-status-high",
        elevated: "border-status-elevated/40 bg-status-elevated/12 text-status-elevated",
        guarded: "border-status-guarded/40 bg-status-guarded/12 text-status-guarded",
        stable: "border-status-stable/40 bg-status-stable/12 text-status-stable",
        info: "border-status-info/40 bg-status-info/12 text-status-info",
        outline: "border-line-strong bg-transparent text-ink-tertiary",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

/** Chip — sentence-case, denser than Badge, used for filters and metadata. */
export function Chip({
  className,
  children,
  onDismiss,
  mono,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  onDismiss?: () => void;
  mono?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-xs border border-line bg-surface-3 px-1.5 text-xs text-ink-secondary",
        mono && "font-mono",
        className,
      )}
      {...props}
    >
      {children}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="-mr-0.5 rounded-xs px-0.5 text-ink-tertiary transition-colors hover:text-ink"
          aria-label="Remove filter"
        >
          ×
        </button>
      )}
    </span>
  );
}
