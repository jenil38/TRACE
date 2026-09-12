"use client";

import * as React from "react";

/**
 * A thunderstorm strike across the sign-in room, fired when the lamp is
 * switched on: two forked bolts and the flash of light they throw.
 *
 * It renders *behind* the lamp, so each flash turns the lamp into a silhouette
 * against the lit room - the shot that makes it read as cinema.
 *
 * Two strikes, deliberately: WCAG 2.3.1 caps general flashes at three per
 * second, and real lightning's flash-dark-flash reads as a storm at two. The
 * parent does not trigger this at all under prefers-reduced-motion.
 */

type Pt = [number, number];
type Strike = { main: Pt[]; branches: Pt[][]; t0: number; intensity: number; x: number };

const HOT = "210, 100%, 97%";
const LAMP = "206, 100%, 87%";
const GLOW = "199, 95%, 74%";
/** How long one strike lives, in ms. */
const STRIKE_MS = 420;
/** When each strike lands after the trigger, and how hard. */
const SEQUENCE: { at: number; intensity: number }[] = [
  { at: 90, intensity: 0.75 },
  { at: 430, intensity: 1 },
];

/**
 * Brightness over a strike's life: the leader, a dip, the return stroke, then
 * the fade - lightning flickers along one fixed channel rather than fading.
 */
const ENVELOPE: [t: number, v: number][] = [
  [0, 0], [30, 1], [80, 0.28], [130, 0.9], [190, 0.55], [STRIKE_MS, 0],
];
function envelope(t: number): number {
  if (t <= 0 || t >= STRIKE_MS) return 0;
  for (let i = 1; i < ENVELOPE.length; i++) {
    const [t1, v1] = ENVELOPE[i];
    if (t <= t1) {
      const [t0, v0] = ENVELOPE[i - 1];
      return v0 + ((t - t0) / (t1 - t0)) * (v1 - v0);
    }
  }
  return 0;
}

const jitter = (amp: number) => (Math.random() * 2 - 1) * amp;

/** Midpoint displacement: each pass halves the segments and the kick. */
function fractalLine(a: Pt, b: Pt, displace: number, levels: number): Pt[] {
  let pts: Pt[] = [a, b];
  let d = displace;
  for (let l = 0; l < levels; l++) {
    const next: Pt[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      const k = jitter(d);
      next.push([(x0 + x1) / 2 + (-(y1 - y0) / len) * k, (y0 + y1) / 2 + ((x1 - x0) / len) * k], pts[i]);
    }
    pts = next;
    d *= 0.52;
  }
  return pts;
}

function makeStrike(w: number, h: number, avoidX: number, intensity: number): Strike {
  // Strike to one side of the lamp, never straight through it.
  const side = Math.random() < 0.5 ? -1 : 1;
  const x = Math.min(w * 0.92, Math.max(w * 0.08, avoidX + side * (w * (0.18 + Math.random() * 0.2))));
  const top: Pt = [x + jitter(40), -10];
  const bottom: Pt = [x + jitter(w * 0.12), h * (0.62 + Math.random() * 0.3)];
  const main = fractalLine(top, bottom, Math.min(w, h) * 0.16, 7);

  const branches: Pt[][] = [];
  const count = 3 + Math.floor(Math.random() * 3);
  for (let b = 0; b < count; b++) {
    const from = main[Math.floor(main.length * (0.15 + Math.random() * 0.55))];
    const dir = Math.random() < 0.5 ? -1 : 1;
    const to: Pt = [from[0] + dir * (60 + Math.random() * 170), from[1] + 70 + Math.random() * 190];
    branches.push(fractalLine(from, to, 34, 5));
  }
  return { main, branches, t0: 0, intensity, x };
}

function strokePath(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

export function Storm({ strikeKey, avoidX }: { strikeKey: number; avoidX?: number }) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    if (!strikeKey) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const start = performance.now();
    const centre = avoidX ?? w / 2;
    const strikes = SEQUENCE.map(({ at, intensity }) => ({
      ...makeStrike(w, h, centre, intensity),
      t0: start + at,
    }));
    const end = start + SEQUENCE[SEQUENCE.length - 1].at + STRIKE_MS;
    let raf = 0;

    const draw = () => {
      const now = performance.now();
      ctx.clearRect(0, 0, w, h);

      for (const s of strikes) {
        const e = envelope(now - s.t0) * s.intensity;
        if (e <= 0) continue;

        // The flash: the whole room lights from where the bolt comes down.
        const flash = ctx.createRadialGradient(s.x, 0, 0, s.x, h * 0.3, Math.max(w, h) * 1.1);
        flash.addColorStop(0, `hsla(${LAMP}, ${0.3 * e})`);
        flash.addColorStop(0.45, `hsla(${GLOW}, ${0.1 * e})`);
        flash.addColorStop(1, `hsla(${GLOW}, ${0.03 * e})`);
        ctx.fillStyle = flash;
        ctx.fillRect(0, 0, w, h);

        // The bolt: wide glow, body, then a white-hot core.
        for (const [width, alpha, hsl] of [
          [18, 0.1, GLOW],
          [6, 0.4, LAMP],
          [2.2, 1, HOT],
        ] as const) {
          ctx.strokeStyle = `hsla(${hsl}, ${alpha * e})`;
          ctx.lineWidth = width;
          strokePath(ctx, s.main);
        }
        for (const branch of s.branches) {
          for (const [width, alpha, hsl] of [
            [8, 0.08, GLOW],
            [1.2, 0.7, HOT],
          ] as const) {
            ctx.strokeStyle = `hsla(${hsl}, ${alpha * e})`;
            ctx.lineWidth = width;
            strokePath(ctx, branch);
          }
        }
      }

      if (now < end) raf = requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, w, h);
    };
  }, [strikeKey, avoidX]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[2] h-full w-full"
    />
  );
}
