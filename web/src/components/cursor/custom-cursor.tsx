"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useIsTouch, usePrefersReducedMotion } from "@/hooks";

/**
 * Desktop cursor: the real OS cursor, reskinned, plus a trace effect.
 *
 * The pointer itself is a native CSS cursor drawn from an SVG (see
 * globals.css), so it moves at hardware speed with zero lag - the old
 * JS-driven dot trailed the mouse on a spring. What runs in JS is only the
 * decoration: a flickering lightning trail, a click shockwave that sweeps
 * past every corner of the viewport, and a context label.
 *
 * Context labels are declared on elements with `data-cursor="…"`, named after
 * what the thing *is* (a document, a relationship), not the gesture - so the
 * interaction vocabulary lives in this one file rather than in call sites.
 *
 * Text fields keep the I-beam and elements with their own cursor (resize,
 * grab, not-allowed) keep it. The lightning and shockwave are off under
 * prefers-reduced-motion; nothing here runs on touch devices.
 */

type CursorState =
  | "default"
  | "graph"
  | "document"
  | "evidence"
  | "relationship"
  | "compare"
  | "drag"
  | "focus";

const LABEL: Partial<Record<CursorState, string>> = {
  graph: "drag to orbit",
  document: "open",
  evidence: "inspect",
  relationship: "trace",
  compare: "compare",
  drag: "drag",
  focus: "focus",
};

/** Sky-blue lightning: a #7DD3FC glow around a paler #BAE6FD core line,
 *  matching the cursor SVG in globals.css. */
const GLOW = "199, 95%, 74%";
const CORE = "201, 94%, 86%";
/** Near-white blue: the white-hot centre of a lightning bolt. */
const HOT = "200, 100%, 96%";
const TRAIL_MS = 320;
/** Resample spacing and max sideways kick of the bolt, in px. */
const BOLT_STEP = 18;
const BOLT_JITTER = 8;
/** Per-point, per-frame chance of a fork crackling off the bolt. */
const FORK_CHANCE = 0.06;
/** Glow → body → core, widest and faintest first. */
const BOLT_PASSES: [width: number, alpha: number, hsl: string][] = [
  [7, 0.1, GLOW],
  [2.6, 0.3, GLOW],
  [0.9, 1, HOT],
];
const WAVE_MS = 950;
const ECHO_DELAY_MS = 110;
const FLASH_MS = 220;
const MAX_POINTS = 64;

export function CursorProvider({ children }: { children: React.ReactNode }) {
  const isTouch = useIsTouch();
  const reduced = usePrefersReducedMotion();

  return (
    <>
      {children}
      {!isTouch && <CursorLayer effects={!reduced} />}
    </>
  );
}

type Point = { x: number; y: number; t: number };
type Wave = Point & { reach: number };
type BoltPoint = { x: number; y: number; life: number };

const jitter = (amp: number) => (Math.random() * 2 - 1) * amp;

/** Perpendicular kick of `p` relative to the line `a`→`b`. */
function kickFrom(a: BoltPoint, b: BoltPoint, p: BoltPoint, amount: number): BoltPoint {
  const nx = -(b.y - a.y);
  const ny = b.x - a.x;
  const len = Math.hypot(nx, ny) || 1;
  return { x: p.x + (nx / len) * amount, y: p.y + (ny / len) * amount, life: p.life };
}

/**
 * Turn the smooth pointer path into a lightning bolt, by two-level midpoint
 * displacement - the standard way to draw a strike.
 *
 * The path is resampled at an even spacing first (a slow drag otherwise
 * yields points a pixel apart and the bolt goes straight), and each interior
 * point is kicked sideways at random: the big irregular kinks. A displaced
 * midpoint is then inserted in every segment, at a fraction of the segment's
 * length: the fine crackle inside each kink. A single regular level reads as a
 * coiled spring; two random levels read as lightning.
 *
 * Re-randomised every frame, which is what makes it flicker. The newest point
 * stays pinned so the bolt always leaves the cursor tip.
 */
function toBolt(trail: Point[], now: number): BoltPoint[] {
  const pts: BoltPoint[] = [];
  const lifeAt = (t: number) => Math.max(0, 1 - (now - t) / TRAIL_MS);
  for (let i = 1; i < trail.length; i++) {
    const a = trail[i - 1];
    const b = trail[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / BOLT_STEP));
    for (let s = i === 1 ? 0 : 1; s <= steps; s++) {
      const f = s / steps;
      pts.push({ x: a.x + dx * f, y: a.y + dy * f, life: lifeAt(a.t + (b.t - a.t) * f) });
    }
  }
  const kinked = pts.map((p, i) =>
    i === 0 || i === pts.length - 1
      ? p
      : kickFrom(pts[i - 1], pts[i + 1], p, jitter(BOLT_JITTER)),
  );

  const bolt: BoltPoint[] = kinked.length ? [kinked[0]] : [];
  for (let i = 1; i < kinked.length; i++) {
    const a = kinked[i - 1];
    const b = kinked[i];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, life: (a.life + b.life) / 2 };
    bolt.push(kickFrom(a, b, mid, jitter(Math.hypot(b.x - a.x, b.y - a.y) * 0.3)), b);
  }
  return bolt;
}

const easeOut = (p: number) => 1 - (1 - p) ** 3;

function CursorLayer({ effects }: { effects: boolean }) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const labelRef = React.useRef<HTMLDivElement>(null);
  const [label, setLabel] = React.useState<string | null>(null);

  React.useEffect(() => {
    document.documentElement.dataset.cursor = "custom";
    return () => {
      delete document.documentElement.dataset.cursor;
    };
  }, []);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = effects && canvas ? canvas.getContext("2d") : null;
    const trail: Point[] = [];
    const waves: Wave[] = [];
    let raf = 0;

    const ring = (
      x: number,
      y: number,
      r: number,
      width: number,
      alpha: number,
      hsl: string = GLOW,
    ) => {
      // A negative radius makes arc() throw, which kills the loop for good.
      if (!ctx || alpha <= 0 || r <= 0) return;
      ctx.strokeStyle = `hsla(${hsl}, ${alpha})`;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    };

    const resize = () => {
      if (!canvas || !ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      if (!ctx) return;
      // performance.now(), not the rAF timestamp: rAF stamps the frame's
      // *start*, which can precede a pointerdown handled in that same frame.
      // The wave's age then came out negative, and so did its radius.
      const now = performance.now();
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      while (trail.length && now - trail[0].t > TRAIL_MS) trail.shift();
      const bolt = toBolt(trail, now);
      if (bolt.length > 1) {
        // Frame-to-frame brightness wobble: the flicker of a live arc.
        const flicker = 0.72 + Math.random() * 0.28;
        for (const [width, alpha, hsl] of BOLT_PASSES) {
          for (let i = 1; i < bolt.length; i++) {
            const a = bolt[i - 1];
            const b = bolt[i];
            if (b.life <= 0) continue;
            ctx.strokeStyle = `hsla(${hsl}, ${alpha * b.life * flicker})`;
            ctx.lineWidth = width * (0.35 + 0.65 * b.life);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }

        // Forks: short jagged offshoots, re-rolled every frame so they
        // crackle in and out rather than growing from the bolt.
        for (let i = 2; i < bolt.length - 1; i++) {
          const p = bolt[i];
          if (Math.random() > FORK_CHANCE * p.life) continue;
          const heading =
            Math.atan2(bolt[i + 1].y - bolt[i - 1].y, bolt[i + 1].x - bolt[i - 1].x) +
            (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.6);
          const fork: [number, number][] = [[p.x, p.y]];
          let [fx, fy] = [p.x, p.y];
          const segments = 3 + Math.floor(Math.random() * 2);
          for (let k = 0; k < segments; k++) {
            const step = 6 + Math.random() * 7;
            const bend = heading + jitter(0.6);
            fx += Math.cos(bend) * step;
            fy += Math.sin(bend) * step;
            fork.push([fx, fy]);
          }
          for (const [width, alpha, hsl] of [
            [2.5, 0.12, GLOW],
            [0.7, 0.8, HOT],
          ] as const) {
            ctx.strokeStyle = `hsla(${hsl}, ${alpha * p.life})`;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(fork[0][0], fork[0][1]);
            for (const [x, y] of fork.slice(1)) ctx.lineTo(x, y);
            ctx.stroke();
          }
        }
      }

      for (let i = waves.length - 1; i >= 0; i--) {
        const w = waves[i];
        const age = Math.max(0, now - w.t);
        if (age > WAVE_MS + ECHO_DELAY_MS * 2) {
          waves.splice(i, 1);
          continue;
        }

        const p = Math.min(1, age / WAVE_MS);
        const fade = 1 - p;
        const r = easeOut(p) * w.reach;
        // Stacked strokes fake a glow far more cheaply than shadowBlur on a
        // viewport-sized arc.
        ring(w.x, w.y, r, 20 * fade + 4, 0.02 * fade);
        ring(w.x, w.y, r, 8 * fade + 2, 0.045 * fade);
        ring(w.x, w.y, r, 1.4, 0.2 * fade, CORE);

        for (let k = 1; k <= 2; k++) {
          const pe = (age - ECHO_DELAY_MS * k) / WAVE_MS;
          if (pe <= 0 || pe >= 1) continue;
          ring(w.x, w.y, easeOut(pe) * w.reach, 1, (0.1 / k) * (1 - pe), CORE);
        }

        const fp = age / FLASH_MS;
        if (fp < 1) {
          ctx.fillStyle = `hsla(${CORE}, ${0.15 * (1 - fp)})`;
          ctx.beginPath();
          ctx.arc(w.x, w.y, 4 + fp * 14, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Idle costs nothing: the loop stops once there is nothing left to fade.
      raf = trail.length > 1 || waves.length ? requestAnimationFrame(draw) : 0;
    };

    const kick = () => {
      if (ctx && !raf) raf = requestAnimationFrame(draw);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (labelRef.current) {
        labelRef.current.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      }

      const el = e.target instanceof Element ? e.target : null;
      const state = el?.closest<HTMLElement>("[data-cursor]")?.dataset.cursor as
        | CursorState
        | undefined;
      setLabel((state && LABEL[state]) || null);

      if (ctx) {
        trail.push({ x: e.clientX, y: e.clientY, t: performance.now() });
        if (trail.length > MAX_POINTS) trail.shift();
        kick();
      }
    };

    const onDown = (e: PointerEvent) => {
      if (!ctx || e.pointerType === "touch" || e.button !== 0) return;
      const { clientX: x, clientY: y } = e;
      // Far enough to clear the most distant corner, so the wave leaves the
      // whole screen rather than dying mid-page.
      const reach =
        Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)) + 40;
      waves.push({ x, y, t: performance.now(), reach });
      kick();
    };

    const onLeave = () => setLabel(null);

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, [effects]);

  return (
    <>
      {effects && (
        <canvas
          ref={canvasRef}
          aria-hidden
          className="pointer-events-none fixed inset-0 z-[100] h-full w-full"
        />
      )}
      <div
        ref={labelRef}
        aria-hidden
        className="pointer-events-none fixed left-0 top-0 z-[101]"
        style={{ transform: "translate3d(-200px, -200px, 0)" }}
      >
        <AnimatePresence>
          {label && (
            <motion.span
              key={label}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: effects ? 0.14 : 0 }}
              className="absolute left-5 top-6 whitespace-nowrap rounded-xs border border-[#7DD3FC]/35 bg-surface-2/90 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-[#BAE6FD] shadow-sm backdrop-blur-sm"
            >
              {label}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
