import { cn } from "@/lib/utils";
import { BRAND } from "@/lib/brand";

/**
 * The TRACE mark.
 *
 * Three stacked evidence planes with a single line descending through them to
 * one anchored node - the trace itself. The glyph draws the product's central
 * claim rather than decorating it: a conclusion at the bottom, connected
 * upward through every layer it rests on, back to the source.
 *
 * Drawn, not sourced. A glyph lifted from an icon set would undercut the
 * "this was deliberately designed" claim the rest of the product makes.
 */
export function Mark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={cn("shrink-0", className)}
      aria-hidden
    >
      {/* three evidence planes, receding */}
      <path
        d="M12 2.5 21 7l-9 4.5L3 7l9-4.5Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
        className="text-ink-secondary"
      />
      <path
        d="M3 12l9 4.5L21 12"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
        className="text-ink-tertiary"
      />
      <path
        d="M3 16.8l9 4.5 9-4.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
        className="text-ink-tertiary opacity-55"
      />
      {/* the trace: source node, descending through every layer to the
          conclusion. This is the only accent-coloured element in the mark. */}
      <path
        d="M12 7v13.4"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
        strokeDasharray="1.6 2.1"
        className="text-accent opacity-70"
      />
      <circle cx="12" cy="7" r="1.9" className="fill-accent" />
    </svg>
  );
}

/**
 * Mark plus wordmark.
 *
 * `descriptor` adds the second line ("Evidence Intelligence") for places where
 * a four-letter name alone would not say what the product is - the rail, the
 * login card. Omit it in dense contexts where the surrounding UI already
 * establishes that.
 */
export function Wordmark({
  className,
  descriptor = false,
  size = "md",
}: {
  className?: string;
  descriptor?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const glyph = { sm: "size-[18px]", md: "size-[22px]", lg: "size-7" }[size];
  const type = {
    sm: "text-xs tracking-[0.16em]",
    md: "text-sm tracking-[0.18em]",
    lg: "text-md tracking-[0.2em]",
  }[size];

  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <Mark className={glyph} />
      <span className="min-w-0">
        {/* Letter-spaced caps: at four characters a wordmark needs the tracking
            to read as a mark rather than as a shouted word. */}
        <span
          className={cn(
            "block font-display font-medium leading-none text-ink",
            type,
          )}
        >
          {BRAND.name}
        </span>
        {descriptor && (
          <span className="mt-1 block font-mono text-[9px] uppercase leading-none tracking-[0.14em] text-ink-tertiary">
            {BRAND.descriptor}
          </span>
        )}
      </span>
    </span>
  );
}
