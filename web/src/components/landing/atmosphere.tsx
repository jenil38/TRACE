"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * The cinematic layer on the landing page.
 *
 * `FieldCanvas` paints the room - paper, columns, dark corners - and holds
 * still. This sits on top of it and makes the room *alive*: the window light
 * swings, a lens throws an anamorphic streak off it, and dust lifts through
 * the beam.
 *
 * Three rules keep it from being decoration that costs the page its budget:
 *
 * 1. Transform and opacity only. Nothing here animates a filter, a gradient
 *    stop or a layout property per frame, so the whole thing composites on the
 *    GPU alongside the scroll.
 * 2. Long periods. Every loop runs 18-60 seconds. A loop short enough to be
 *    noticed as a loop reads as a banner advert, not as a room.
 * 3. Deterministic placement. The motes are laid out from an index, never from
 *    `Math.random`, or the server and the client would disagree on the first
 *    frame and React would throw out the whole tree.
 *
 * Under prefers-reduced-motion the layer still renders - the light, the flare
 * and the dark corners are *composition*, and removing them would change what
 * the page looks like rather than how much it moves. Only the movement stops.
 */

const MOTE_COUNT = 26;

/** A cheap deterministic hash, so each mote gets its own path from its index. */
function seeded(i: number, salt: number) {
  const v = Math.sin((i + 1) * salt) * 10000;
  return v - Math.floor(v);
}

/**
 * Every value is rounded to a fixed precision and emitted as a string.
 *
 * This is not tidiness. React serialises an inline numeric style on the server
 * with limited precision (`1.9479956` becomes `1.948px`) but hands the client
 * the full float, and hydration then reports a mismatched attribute on all
 * twenty-six particles. Pre-formatting makes both sides byte-identical.
 */
const MOTES = Array.from({ length: MOTE_COUNT }, (_, i) => ({
  left: `${(4 + seeded(i, 12.9898) * 92).toFixed(3)}%`,
  top: `${(42 + seeded(i, 43.233) * 58).toFixed(3)}%`,
  size: `${(1 + seeded(i, 93.989) * 2.4).toFixed(2)}px`,
  // Motes further from the light drift less and glow less.
  peak: (0.25 + seeded(i, 27.611) * 0.5).toFixed(3),
  driftX: `${((seeded(i, 61.07) - 0.5) * 140).toFixed(2)}px`,
  rise: `${(-(220 + seeded(i, 18.42) * 420)).toFixed(2)}px`,
  duration: (26 + seeded(i, 55.31) * 34).toFixed(2),
  delay: (seeded(i, 71.9) * 30).toFixed(2),
}));

export function Atmosphere({ className }: { className?: string }) {
  const reduced = usePrefersReducedMotion();

  return (
    <div
      aria-hidden
      className={cn(
        "atmosphere pointer-events-none fixed inset-0 z-[1] overflow-hidden",
        className,
      )}
    >
      {/* The window light, swinging. Wide and heavily blurred: a hard-edged
          beam reads as a spotlight on a stage, and this is daylight through
          glass somewhere off-frame. */}
      <div
        className="absolute -inset-y-[30%] left-[-14%] w-[78%] origin-top"
        style={{
          background:
            "linear-gradient(100deg, transparent 8%, hsl(var(--field-bloom) / 0.14) 42%, hsl(var(--field-bloom) / 0.05) 64%, transparent 82%)",
          filter: "blur(30px)",
          transform: "skewX(-15deg)",
          animation: reduced ? undefined : "shaft-swing 52s ease-in-out infinite",
        }}
      />

      {/* Anamorphic streak: the horizontal flare a wide lens throws off a
          highlight. One of the two or three details that separate "dark theme"
          from "shot on something". */}
      <div
        className="absolute left-1/2 top-[26%] h-px w-[86vw] -translate-x-1/2"
        style={{
          // Cream, not coral. A flare is the lens reacting to light; tinting it
          // with the accent would read as a brand colour wash across the page.
          background:
            "linear-gradient(to right, transparent, hsl(42 60% 84% / 0.14) 22%, hsl(44 70% 90% / 0.38) 50%, hsl(42 60% 84% / 0.14) 78%, transparent)",
          filter: "blur(2.5px)",
          animation: reduced ? undefined : "flare-breathe 34s ease-in-out infinite",
        }}
      />
      {/* its bloom */}
      <div
        className="absolute left-1/2 top-[26%] h-24 w-[70vw] -translate-x-1/2 -translate-y-1/2"
        style={{
          background:
            "radial-gradient(closest-side, hsl(42 55% 76% / 0.07), transparent)",
          animation: reduced ? undefined : "flare-breathe 34s ease-in-out infinite",
        }}
      />

      {/* Dust in the beam. */}
      {!reduced &&
        MOTES.map((m, i) => (
          <span
            key={i}
            className="mote"
            style={{
              left: m.left,
              top: m.top,
              width: m.size,
              height: m.size,
              ["--mote-x" as string]: m.driftX,
              ["--mote-rise" as string]: m.rise,
              ["--mote-peak" as string]: m.peak,
              animation: `mote ${m.duration}s linear ${m.delay}s infinite`,
            }}
          />
        ))}

      {/* Dark corners, applied last so nothing above escapes them. Heavier
          than the room's own vignette: this is the lens, not the lighting. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(130% 110% at 46% 36%, transparent 28%, hsl(var(--bg-sunken) / 0.55) 74%, hsl(var(--bg-sunken) / 0.92) 100%)",
        }}
      />
    </div>
  );
}
