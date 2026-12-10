"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Panel - the single container primitive. Everything in the product that has a
 * header and a body uses this, which is what keeps surface elevation and
 * heading rhythm consistent across otherwise unrelated screens.
 *
 * The header is a label strip rather than a title bar: slightly sunken, with
 * the name set in mono caps the way a drawer in a filing cabinet is labelled.
 * It costs one line of height and it is what makes twenty panels on a dense
 * screen read as one cabinet rather than twenty unrelated boxes.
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
        <header className="flex min-h-[2.5rem] shrink-0 items-center justify-between gap-3 border-b border-line-subtle bg-surface-1/60 px-3.5 py-1.5">
          <div className="min-w-0">
            {eyebrow && <p className="label-micro mb-0.5">{eyebrow}</p>}
            {title && (
              <h2 className="truncate font-mono text-[11px] uppercase tracking-[0.14em] text-ink-secondary">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 truncate text-xs tracking-normal text-ink-tertiary">
                {description}
              </p>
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

/**
 * Section heading used on full pages (not inside panels).
 *
 * A level-1 heading is the name of the screen, and it is set in the display
 * serif with a brass rule under the eyebrow - the same treatment the landing
 * page gives a chapter. That is deliberate: the marketing surface and the
 * working surface are one product, and a reader who arrives from the landing
 * page should recognise the voice. Levels 2 and 3 stay in the interface sans,
 * because inside a screen the headings are furniture, not announcements.
 */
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
        {eyebrow && (
          <div className="mb-2 flex items-center gap-3">
            <p className="label-micro">{eyebrow}</p>
            {level === 1 && (
              <span
                aria-hidden
                className="rule-brass h-px w-16 opacity-50 sm:w-24"
              />
            )}
          </div>
        )}
        <Tag
          className={cn(
            "text-ink",
            level === 1
              ? "font-display text-[1.9rem] leading-none tracking-[-0.02em]"
              : "text-lg font-medium tracking-[-0.012em]",
          )}
        >
          {title}
        </Tag>
        {description && (
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
