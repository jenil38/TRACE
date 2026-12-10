"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
import { use3DEnabled } from "@/hooks";
import { useFieldState } from "./field-store";

/**
 * The single persistent ambient layer behind the product.
 *
 * One WebGL context for the whole application. Before this existed, each
 * `SceneWrapper` created its own `<Canvas>` and the landing page mounted two at
 * once - browsers cap simultaneous contexts (~16) and evict the oldest, which
 * shows up as a scene silently going blank rather than as an error.
 *
 * The room itself is CSS, deliberately. It is a warm dark archive lit from one
 * high window: ruled paper running the full width, a shaft of light falling
 * across it from the upper left, columns marking the ledger, and dark corners.
 *
 * It is drawn flat, not in perspective. The previous version raked a grid into
 * the floor and lit a horizon across it, which gave every page a vanishing
 * point and a skyline - a landscape. This product is not a landscape; it is a
 * document on a table, seen from above. Flat rules say that in one decision.
 *
 * If WebGL is unavailable the same visual intent survives intact, so no layout,
 * contrast or workflow depends on the canvas existing.
 */

const FieldHost = dynamic(() => import("./field-host"), { ssr: false });

export function FieldCanvas({
  className,
  intensity = 1,
  webgl = true,
}: {
  className?: string;
  /** Scales particle size and brightness. Landing uses 1; product uses ~0.7 so
   *  the environment never competes with dense working content. */
  intensity?: number;
  /**
   * Whether this instance may take a WebGL context.
   *
   * Off inside the product. Browsers cap simultaneous contexts and evict the
   * oldest, so a full-bleed ambient canvas competing with the constellation
   * meant one of them went blank - and the one that lost was the one carrying
   * data. Ambient motion is worth a context on the landing page, where it is
   * the subject; it is not worth one behind a working dashboard, where the CSS
   * room already carries the entire look.
   */
  webgl?: boolean;
}) {
  const caps = use3DEnabled();
  const { dimmed } = useFieldState();

  return (
    <div
      aria-hidden
      style={{ opacity: dimmed ? 0.4 : 1 }}
      className={cn(
        "pointer-events-none fixed inset-0 z-0 overflow-hidden bg-field",
        "transition-opacity duration-deliberate ease-out",
        className,
      )}
    >
      {/* The paper. Ruled the full width of the viewport and held at a low
          alpha: close enough to read as a surface with a grain, far enough
          from legible that it never competes with a real table of numbers. */}
      <div
        className="absolute inset-0 opacity-[0.55]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(to bottom, hsl(var(--line-subtle) / 0.42) 0 1px, transparent 1px 38px)",
        }}
      />

      {/* Ledger columns: four verticals, much fainter than the rules. Two axes
          at different weights is what separates ruled paper from graph paper. */}
      <div
        className="absolute inset-0 opacity-[0.5]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(to right, hsl(var(--line-subtle) / 0.3) 0 1px, transparent 1px 25vw)",
        }}
      />

      {/* The shaft. One directional light entering from the upper left, warm,
          and wide enough that it reads as a window rather than a spotlight.
          Skewed so it falls across the page instead of straight down it. */}
      <div
        className="absolute -inset-y-[20%] left-[-10%] w-[70%] opacity-[0.5]"
        style={{
          transform: "skewX(-14deg)",
          background:
            "linear-gradient(100deg, transparent, hsl(var(--field-bloom) / 0.09) 42%, hsl(var(--field-bloom) / 0.035) 62%, transparent 78%)",
          filter: "blur(22px)",
        }}
      />

      {/* Where the shaft lands: a shallow pool of warmth low on the page. */}
      <div
        className="absolute inset-x-0 bottom-0 h-[42%]"
        style={{
          background:
            "radial-gradient(120% 100% at 32% 120%, hsl(var(--field-bloom) / 0.07), transparent 68%)",
        }}
      />

      {caps.enabled && webgl && <FieldHost intensity={intensity} />}

      {/* Dark corners. Heavier than the previous vignette because the room is
          warmer: without it the light leak spreads to the edges and the whole
          frame turns sepia, which reads as a filter rather than as lighting. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(125% 105% at 42% 38%, transparent 34%, hsl(var(--field) / 0.72) 76%, hsl(var(--bg-sunken) / 0.95) 100%)",
        }}
      />
    </div>
  );
}
