"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
import { use3DEnabled } from "@/hooks";
import { useFieldState } from "./field-store";

/**
 * The single persistent WebGL layer behind the product.
 *
 * One context for the whole application. Before this existed, each `SceneWrapper`
 * created its own `<Canvas>` and the landing page mounted two at once - browsers
 * cap simultaneous contexts (~16) and evict the oldest, which shows up as a
 * scene silently going blank rather than as an error.
 *
 * Mounted once in the product shell and once on the landing page, at z-index 0.
 * Everything else composites above it. If WebGL is unavailable, the same visual
 * intent is carried by a CSS gradient - so no layout, contrast or workflow
 * depends on the canvas existing.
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
   * floor already carries the entire look.
   */
  webgl?: boolean;
}) {
  const caps = use3DEnabled();
  const { dimmed } = useFieldState();

  return (
    <div
      aria-hidden
      style={{ opacity: dimmed ? 0.45 : 1 }}
      className={cn(
        "pointer-events-none fixed inset-0 z-0 overflow-hidden bg-field",
        "transition-opacity duration-deliberate ease-out",
        className,
      )}
    >
      {/* The CSS floor. Always painted, so the field has a defined look before
          the canvas loads, if it never loads, and behind it once it does. */}
      {/* Directional light, not a blob.
          This was two large radial gradients - a soft coloured mass sitting in
          the upper-left of every page, which is the "giant blurred colour blob"
          look the brief rules out and the single biggest reason the landing
          read as a generic AI startup. Replaced with a shallow linear wash from
          the top edge plus a very wide, very faint floor: the same sense of an
          illuminated space, but it behaves like light entering a room rather
          than a coloured shape floating in one. Kept under 6% alpha so it
          never competes with a panel edge. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, hsl(var(--field-bloom) / 0.055) 0%, transparent 38%)," +
            "radial-gradient(140% 55% at 50% 108%, hsl(var(--field-bloom) / 0.04), transparent 70%)",
        }}
      />
      <div className="field-grid absolute inset-0 opacity-[0.28]" />

      {/* The receding floor.
          This carries the depth, in CSS, deliberately. The WebGL lattice above
          it kept failing to size itself and shipped as a black screen more than
          once; depth that the product's whole identity rests on should not
          depend on a renderer measuring its container correctly. A perspective-
          transformed grid is bulletproof, costs nothing, works on mobile and
          under reduced motion, and reads as the analytical surface a case is
          laid out on. WebGL is now enhancement on top of this, not the floor. */}
      <div
        className="absolute inset-x-[-60%] bottom-0 h-[46%] origin-bottom"
        style={{
          transform: "perspective(340px) rotateX(64deg)",
          backgroundImage:
            "repeating-linear-gradient(to right, hsl(var(--accent) / 0.16) 0 1px, transparent 1px 68px)," +
            "repeating-linear-gradient(to bottom, hsl(var(--accent) / 0.13) 0 1px, transparent 1px 68px)",
          maskImage:
            "linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.55) 34%, transparent 78%)",
          WebkitMaskImage:
            "linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.55) 34%, transparent 78%)",
        }}
      />

      {/* Horizon: a single thin line where the floor meets the dark, with a
          shallow glow above it. One lit edge does more for depth than any
          amount of atmosphere. */}
      <div
        className="absolute inset-x-0"
        style={{
          top: "54%",
          height: "1px",
          background:
            "linear-gradient(to right, transparent, hsl(var(--accent) / 0.22) 26%, hsl(var(--accent) / 0.30) 50%, hsl(var(--accent) / 0.22) 74%, transparent)",
        }}
      />
      <div
        className="absolute inset-x-0"
        style={{
          top: "42%",
          height: "12%",
          background:
            "linear-gradient(to top, hsl(var(--accent) / 0.05), transparent)",
        }}
      />

      {caps.enabled && webgl && <FieldHost intensity={intensity} />}

      {/* Vignette: keeps the viewport edges dark so panel borders stay crisp
          wherever the bloom happens to drift. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(120% 100% at 50% 50%, transparent 45%, hsl(var(--field) / 0.85) 100%)",
        }}
      />
    </div>
  );
}
