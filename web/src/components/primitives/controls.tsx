"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as SeparatorPrimitive from "@radix-ui/react-separator";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";
import {
  TravellingIndicator,
  useTravellingIndicator,
} from "@/components/motion/traveller";

/* ------------------------------------------------------------------- input -- */

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }
>(({ className, mono, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-8 w-full rounded-sm border border-line bg-surface-2 px-2.5 text-base text-ink",
      "placeholder:text-ink-tertiary",
      "transition-colors duration-fast",
      "hover:border-line-strong focus:border-accent/50",
      "disabled:cursor-not-allowed disabled:opacity-50",
      mono && "font-mono text-sm",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "w-full resize-none rounded-sm border border-line bg-surface-2 px-2.5 py-2 text-base leading-relaxed text-ink",
      "placeholder:text-ink-tertiary transition-colors duration-fast",
      "hover:border-line-strong focus:border-accent/50",
      className,
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";

/** Label is always visible - placeholder-as-label is banned (docs/16 §C5). */
export function Field({
  label,
  hint,
  error,
  required,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  htmlFor: string;
  children: React.ReactNode;
}) {
  const hintId = `${htmlFor}-hint`;
  const errId = `${htmlFor}-error`;
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-ink-secondary">
        {label}
        {required && (
          <span className="ml-1 text-ink-tertiary" aria-hidden>
            (required)
          </span>
        )}
      </label>
      {React.isValidElement(children)
        ? React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
            id: htmlFor,
            "aria-describedby": error ? errId : hint ? hintId : undefined,
            "aria-invalid": error ? true : undefined,
            "aria-required": required || undefined,
          })
        : children}
      {hint && !error && (
        <p id={hintId} className="text-xs text-ink-tertiary">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="text-xs text-status-critical">
          {error}
        </p>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- separator -- */

export const Separator = React.forwardRef<
  React.ElementRef<typeof SeparatorPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SeparatorPrimitive.Root>
>(({ className, orientation = "horizontal", decorative = true, ...props }, ref) => (
  <SeparatorPrimitive.Root
    ref={ref}
    decorative={decorative}
    orientation={orientation}
    className={cn(
      "shrink-0 bg-line-subtle",
      orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
      className,
    )}
    {...props}
  />
));
Separator.displayName = "Separator";

/* ------------------------------------------------------------------ switch -- */

export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border border-line",
      "transition-colors duration-fast",
      "data-[state=checked]:border-accent/50 data-[state=checked]:bg-accent/30",
      "data-[state=unchecked]:bg-surface-3",
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block size-3 rounded-full bg-ink-secondary shadow-e1",
        "transition-transform duration-fast ease-out",
        "data-[state=checked]:translate-x-[15px] data-[state=checked]:bg-accent",
        "data-[state=unchecked]:translate-x-[2px]",
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = "Switch";

/* ----------------------------------------------------------------- popover -- */

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = "start", sideOffset = 6, ...props }, ref) => (
  <PopoverPrimitive.Portal>
    <PopoverPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      className={cn(
        "z-50 w-72 surface-e3 p-1 outline-none",
        "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]",
        "data-[state=closed]:animate-out data-[state=closed]:fade-out-0",
        "data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1",
        "duration-base",
        className,
      )}
      {...props}
    />
  </PopoverPrimitive.Portal>
));
PopoverContent.displayName = "PopoverContent";

/* --------------------------------------------------------------------- kbd -- */

export function Kbd({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <kbd
      className={cn(
        "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-xs",
        "border border-line-strong bg-surface-3 px-1",
        "font-mono text-[10px] font-medium text-ink-tertiary",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/* ---------------------------------------------------------------- segmented -- */

/**
 * A segmented control whose selection *travels*.
 *
 * The selected state used to be a background colour on whichever button
 * happened to be active, so switching option read as one highlight vanishing
 * and another appearing. Here a single pill is measured onto the active
 * option and sprung into place, so the selection becomes one object sliding
 * to its new home. See `TravellingIndicator` for why this is measured rather
 * than handed to Framer's `layoutId`.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = "sm",
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: React.ReactNode }[];
  size?: "xs" | "sm";
  label: string;
}) {
  const { containerRef, box } = useTravellingIndicator<HTMLDivElement>(value);

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label={label}
      className="relative inline-flex items-center gap-0.5 border border-line bg-surface-2 p-0.5"
    >
      <TravellingIndicator
        box={box}
        className="top-0.5 bottom-0.5 border border-accent/35 bg-surface-4 shadow-e1"
      />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={active}
            type="button"
            data-traveller={active ? "active" : undefined}
            onClick={() => onChange(o.value)}
            className={cn(
              // Above the indicator, which is painted first so it sits behind
              // every label rather than only the one it currently covers.
              "relative z-10 inline-flex items-center gap-1.5 px-2 font-medium",
              "transition-colors duration-fast",
              size === "xs" ? "h-5 text-2xs" : "h-6 text-xs",
              active ? "text-ink" : "text-ink-tertiary hover:text-ink-secondary",
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- progress -- */

export function Progress({
  value,
  className,
  tone = "accent",
  label,
}: {
  value: number;
  className?: string;
  tone?: "accent" | "critical" | "elevated" | "stable" | "neutral";
  label?: string;
}) {
  const toneClass = {
    accent: "bg-accent",
    critical: "bg-status-critical",
    elevated: "bg-status-elevated",
    stable: "bg-status-stable",
    neutral: "bg-ink-tertiary",
  }[tone];

  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(value * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn("h-1 w-full overflow-hidden rounded-full bg-surface-3", className)}
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-base ease-precise", toneClass)}
        style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- skeleton -- */

export function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden className={cn("skeleton", className)} {...props} />;
}
