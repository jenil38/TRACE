"use client";

import * as React from "react";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { cn } from "@/lib/utils";
import { useIsDesktop, usePrefersReducedMotion } from "@/hooks";

/**
 * Spatial depth primitive.
 *
 * Wraps content — usually a `Panel` — in a plane of the depth field. It does
 * *not* replace `Panel`: composition rather than a parallel container, so every
 * existing surface keeps one definition of header rhythm and padding.
 *
 * Depth is expressed as opacity + scale + blur rather than `translateZ` alone.
 * That keeps it a compositor-only change (no layout, no repaint), and it means
 * the reduced-motion fallback is the same declaration with the blur removed
 * instead of a separate code path.
 *
 * The panels are DOM, deliberately. The environment behind them is WebGL, but
 * anything holding selectable text, a form control or a PDF has to stay in the
 * document or it stops being readable, focusable and screen-reader addressable.
 */

export type DepthPlane = "foreground" | "midground" | "background";

/** Maximum pointer tilt. 1.5° is under the threshold where text starts to
 *  shimmer on a 1× display, which is the point of picking it rather than
 *  something more dramatic. */
const MAX_TILT_DEG = 1.5;

const PLANE_CLASS: Record<DepthPlane, string> = {
  foreground: "opacity-100",
  midground: "opacity-[var(--plane-mid-opacity)]",
  background: "opacity-[var(--plane-back-opacity)]",
};

const PLANE_SHADOW: Record<DepthPlane, string> = {
  foreground: "shadow-lift-3",
  midground: "shadow-lift-2",
  background: "shadow-none",
};

export interface SpatialPanelProps {
  children: React.ReactNode;
  /** Which depth plane this surface occupies. Default: foreground. */
  plane?: DepthPlane;
  /** Pointer parallax. Ignored on touch, under reduced-motion, and whenever
   *  `interactive` content is present — see `containsInput`. */
  tilt?: boolean;
  /** Translucent material with a lit top edge. Turn off for surfaces that sit
   *  flush against another (a rail against the viewport edge). */
  material?: boolean;
  /** Draws the accent rim. Use for the object currently under investigation. */
  focused?: boolean;
  /** Draws the warm rim. Reserved for contradictions. */
  conflict?: boolean;
  /** Set when the panel holds inputs — suppresses tilt so a cursor never
   *  chases a moving text field. */
  containsInput?: boolean;
  className?: string;
  contentClassName?: string;
  as?: "div" | "section" | "aside" | "article";
  style?: React.CSSProperties;
}

export function SpatialPanel({
  children,
  plane = "foreground",
  tilt = false,
  material = true,
  focused = false,
  conflict = false,
  containsInput = false,
  className,
  contentClassName,
  as = "div",
  style,
}: SpatialPanelProps) {
  const isDesktop = useIsDesktop();
  const reduced = usePrefersReducedMotion();

  const tiltEnabled = tilt && isDesktop && !reduced && !containsInput;

  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const sx = useSpring(px, { stiffness: 140, damping: 22, mass: 1.1 });
  const sy = useSpring(py, { stiffness: 140, damping: 22, mass: 1.1 });

  // Pointer position maps to rotation on the opposite axis: moving the cursor
  // right rotates the panel's left edge toward the viewer, which is how a real
  // surface behaves under a moving light.
  const rotateY = useTransform(sx, [-0.5, 0.5], [-MAX_TILT_DEG, MAX_TILT_DEG]);
  const rotateX = useTransform(sy, [-0.5, 0.5], [MAX_TILT_DEG, -MAX_TILT_DEG]);

  const onPointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!tiltEnabled) return;
      const r = e.currentTarget.getBoundingClientRect();
      px.set((e.clientX - r.left) / r.width - 0.5);
      py.set((e.clientY - r.top) / r.height - 0.5);
    },
    [tiltEnabled, px, py],
  );

  const onPointerLeave = React.useCallback(() => {
    px.set(0);
    py.set(0);
  }, [px, py]);

  const MotionTag = motion[as];

  return (
    <MotionTag
      onPointerMove={tiltEnabled ? onPointerMove : undefined}
      onPointerLeave={tiltEnabled ? onPointerLeave : undefined}
      style={{
        ...style,
        ...(tiltEnabled ? { rotateX, rotateY, transformPerspective: 1400 } : null),
        scale:
          plane === "midground"
            ? "var(--plane-mid-scale)"
            : plane === "background"
              ? "var(--plane-back-scale)"
              : undefined,
        filter:
          plane === "background" && !reduced
            ? "blur(var(--plane-back-blur))"
            : undefined,
      }}
      className={cn(
        "relative min-w-0 rounded-md transition-[box-shadow,opacity] duration-base ease-out",
        PLANE_CLASS[plane],
        PLANE_SHADOW[plane],
        material && [
          "border border-line/70",
          "bg-surface-2/[var(--panel-translucency)]",
          "supports-[backdrop-filter:blur(0px)]:backdrop-blur-[12px]",
          "supports-[backdrop-filter:blur(0px)]:backdrop-saturate-[1.1]",
        ],
        focused && "border-accent/45 shadow-glow",
        conflict && "border-signal-warm/45 shadow-glow-warm",
        // The background plane is context, not a target. Removing it from the
        // pointer and tab order stops it stealing focus from the work.
        plane === "background" && "pointer-events-none",
        className,
      )}
      aria-hidden={plane === "background" ? true : undefined}
    >
      {/* Dense content sits on an opaque inner surface. Translucency is a frame
          effect; running body text or a table over a blurred backdrop is where
          this style stops being readable. */}
      <div className={cn("min-w-0", contentClassName)}>{children}</div>
    </MotionTag>
  );
}

/**
 * The stage a set of SpatialPanels share.
 *
 * One perspective origin for all children, so panels at different depths agree
 * about where the viewer is standing. Without it each panel establishes its own
 * vanishing point and the group reads as unrelated cards that happen to be
 * rotated.
 */
export function SpatialStage({
  children,
  className,
  perspective = 1600,
}: {
  children: React.ReactNode;
  className?: string;
  perspective?: number;
}) {
  return (
    <div
      className={cn("relative", className)}
      style={{ perspective: `${perspective}px`, transformStyle: "preserve-3d" }}
    >
      {children}
    </div>
  );
}
