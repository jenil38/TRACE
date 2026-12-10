import { cn } from "@/lib/utils";
import { BRAND } from "@/lib/brand";

/**
 * The TRACE mark.
 *
 * A registration target locked onto one line of one page: corner ticks framing
 * a plate, three rules standing for the document, and a brass reticle sitting
 * on the middle one.
 *
 * The glyph draws the product's central claim rather than decorating it. The
 * claim is not "layers of evidence" - that was the old mark, and it described
 * storage. It is that any statement can be resolved to the exact line it came
 * from, which is an act of *aiming*: the reticle is the whole idea, and it is
 * the only part in brass.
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
      {/* the plate: four corner registration ticks, never a closed box - a
          closed box reads as a container, and this is a field of view */}
      <path
        d="M3.2 7.4V3.2h4.2M16.6 3.2h4.2v4.2M20.8 16.6v4.2h-4.2M7.4 20.8H3.2v-4.2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="square"
        className="text-ink-secondary"
      />

      {/* the document: lines of text, unresolved */}
      <path
        d="M7.6 9.1h8.8M7.6 14.9h8.8"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        className="text-ink-tertiary opacity-60"
      />

      {/* the located line, and the reticle on it */}
      <path
        d="M7.6 12h8.8"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        className="text-accent"
      />
      <circle
        cx="12"
        cy="12"
        r="2.7"
        stroke="currentColor"
        strokeWidth="1.2"
        className="text-accent"
      />
      <circle cx="12" cy="12" r="0.95" className="fill-accent" />
    </svg>
  );
}

/**
 * Mark plus wordmark.
 *
 * Set in the display serif rather than the UI grotesque. Four letters at wide
 * tracking in a high-contrast face is a mark; the same four in the interface
 * font is a label that happens to be in the corner.
 *
 * `descriptor` adds the second line ("Evidence Intelligence") for places where
 * a four-letter name alone would not say what the product is - the console,
 * the sign-in card. Omit it in dense contexts where the surrounding UI already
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
  const glyph = { sm: "size-[19px]", md: "size-[23px]", lg: "size-[30px]" }[size];
  const type = {
    sm: "text-[0.95rem] tracking-[0.3em]",
    md: "text-[1.15rem] tracking-[0.32em]",
    lg: "text-[1.6rem] tracking-[0.34em]",
  }[size];

  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <Mark className={glyph} />
      <span className="min-w-0">
        <span
          className={cn(
            // The right padding compensates for the trailing letter-space, so
            // the mark still looks optically centred against what follows it.
            "block pr-[0.3em] font-display uppercase leading-none text-ink",
            type,
          )}
        >
          {BRAND.name}
        </span>
        {descriptor && (
          <span className="mt-1.5 block font-mono text-[9px] uppercase leading-none tracking-[0.22em] text-ink-tertiary">
            {BRAND.descriptor}
          </span>
        )}
      </span>
    </span>
  );
}
