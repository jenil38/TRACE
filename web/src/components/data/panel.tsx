"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Panel — the single container primitive. Everything in the product that has a
 * header and a body uses this, which is what keeps surface elevation and
 * heading rhythm consistent across otherwise unrelated screens.
 */
export function Panel({
  title,
  eyebrow,
  description,
  actions,
  children,
  className,
  bodyClassName,
  flush,
  as: Tag = "section",
}: {
  title?: React.ReactNode;
  eyebrow?: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  flush?: boolean;
  as?: "section" | "div" | "aside";
}) {
  return (
    <Tag className={cn("surface-e1 flex min-w-0 flex-col", className)}>
      {(title || actions || eyebrow) && (
        <header className="flex min-h-[2.75rem] shrink-0 items-center justify-between gap-3 border-b border-line-subtle px-3.5 py-2">
          <div className="min-w-0">
            {eyebrow && <p className="label-micro mb-0.5">{eyebrow}</p>}
            {title && (
              <h2 className="truncate text-sm font-medium tracking-[-0.005em] text-ink">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 truncate text-xs text-ink-tertiary">{description}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={cn("min-h-0 flex-1", !flush && "p-3.5", bodyClassName)}>
        {children}
      </div>
    </Tag>
  );
}

/** Section heading used on full pages (not inside panels). */
export function SectionHeading({
  eyebrow,
  title,
  description,
  actions,
  className,
  level = 2,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
  level?: 1 | 2 | 3;
}) {
  const Tag = `h${level}` as "h1" | "h2" | "h3";
  return (
    <div className={cn("flex items-end justify-between gap-4", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="label-micro mb-1.5">{eyebrow}</p>}
        <Tag
          className={cn(
            "font-medium tracking-[-0.012em] text-ink",
            level === 1 ? "text-xl" : "text-lg",
          )}
        >
          {title}
        </Tag>
        {description && (
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-secondary">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
