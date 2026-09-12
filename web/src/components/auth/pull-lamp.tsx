"use client";

import * as React from "react";
import {
  animate,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * A designer dome pendant with a pull chain, for the sign-in screen: the only
 * thing visible in an otherwise black room.
 *
 * Off, it sways slowly on its cord with a dim, unsteady ember glowing in the
 * dome's mouth. Click the dome, or drag the chain down and release the way a
 * real one works, and the bulb stutters on — a few failed flickers, then
 * steady — throwing a moonlight beam that swings with the lamp.
 *
 * Colour comes from `--lamp` / `--lamp-glow` on an ancestor, so the whole
 * scene retints from one place.
 *
 * The lamp (`PullLamp`) and its light (`LampLight`) are separate layers so the
 * page can stack them around its content: lamp above everything, beam *under*
 * the form so it lights the card rather than tinting its text. Both take the
 * same `sway` value, which keeps the beam hanging off the bulb as it swings.
 *
 * Accessibility:
 * - The chain's handle is a real `<button role="switch">`, reachable by
 *   keyboard; Enter and Space toggle it. Clicking the dome is a pointer
 *   shortcut to the same switch, not a second control.
 * - Under `prefers-reduced-motion` nothing sways or flickers; the light
 *   cross-fades.
 */

const PULL_THRESHOLD = 46;

/** Geometry shared by the lamp and its beam, so the light leaves the bulb. */
export const LAMP_WIRE_PX = 104;
const SHADE_W = 190;
const SHADE_H = 119;
/** The dome's mouth, in px from the top of the shade (y=82 of a 100 viewBox). */
const RIM_Y = Math.round((82 / 100) * SHADE_H);
const BEAM_TOP_PX = LAMP_WIRE_PX + RIM_Y - 2;

/** The switch-on stutter, shared so the bulb and the beam flicker as one. */
const SWITCH_ON = {
  opacity: [0, 1, 0.1, 0.85, 0.25, 1],
  times: [0, 0.1, 0.22, 0.38, 0.52, 1],
  duration: 0.95,
};

/** An unsteady ember while the lamp is off: never quite out, never steady. */
const EMBER = {
  opacity: [0.22, 0.4, 0.16, 0.34, 0.12, 0.38, 0.22],
  times: [0, 0.14, 0.3, 0.46, 0.6, 0.8, 1],
  duration: 4.2,
};

/**
 * The slow swing both layers hang from. Owned by the page and passed to each,
 * so the beam and the lamp can never drift out of step.
 */
export function useLampSway(): MotionValue<number> {
  const reduced = usePrefersReducedMotion();
  const sway = useMotionValue(0);
  React.useEffect(() => {
    if (reduced) {
      sway.set(0);
      return;
    }
    sway.set(-1.2);
    const controls = animate(sway, 1.2, {
      duration: 5,
      repeat: Infinity,
      repeatType: "mirror",
      ease: "easeInOut",
    });
    return () => controls.stop();
  }, [reduced, sway]);
  return sway;
}

export function PullLamp({
  lit,
  onToggle,
  sway,
  className,
}: {
  lit: boolean;
  onToggle: (next: boolean) => void;
  sway: MotionValue<number>;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();

  // Raw pointer displacement, and the springy value the chain renders at.
  // Separating them is what lets the chain overshoot slightly on release.
  const pull = useMotionValue(0);
  const chainY = useSpring(pull, { stiffness: 260, damping: 18, mass: 0.6 });
  const chainStretch = useTransform(chainY, (v) => 1 + Math.min(v, 90) / 300);

  // Unique per instance: a second copy of the lamp in the page (Next streams
  // a hidden one while suspended) must not steal the gradients by id.
  const uid = React.useId().replace(/:/g, "");
  const metalId = `dome-metal-${uid}`;
  const sheenId = `dome-sheen-${uid}`;
  const mouthId = `dome-mouth-${uid}`;

  const [dragging, setDragging] = React.useState(false);

  const release = React.useCallback(() => {
    setDragging(false);
    if (pull.get() >= PULL_THRESHOLD) onToggle(!lit);
    pull.set(0);
  }, [lit, onToggle, pull]);

  // Pointer is tracked on the window so a fast drag that leaves the chain
  // still completes — otherwise the lamp feels broken exactly when pulled hard.
  React.useEffect(() => {
    if (!dragging) return;
    const startY = pull.get();
    let originY: number | null = null;

    const move = (e: PointerEvent) => {
      originY ??= e.clientY;
      pull.set(Math.max(0, Math.min(110, startY + e.clientY - originY)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release, { once: true });
    window.addEventListener("pointercancel", release, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [dragging, pull, release]);

  // Everything that glows shares one state machine: ember while off, stutter
  // on, hold.
  const glow = (litOpacity: number, emberScale: number) =>
    reduced
      ? { animate: { opacity: lit ? litOpacity : 0.25 * emberScale }, transition: { duration: 0.4 } }
      : lit
        ? {
            animate: { opacity: SWITCH_ON.opacity.map((o) => o * litOpacity) },
            transition: { duration: SWITCH_ON.duration, times: SWITCH_ON.times },
          }
        : {
            animate: { opacity: EMBER.opacity.map((o) => o * emberScale) },
            transition: {
              duration: EMBER.duration,
              times: EMBER.times,
              repeat: Infinity,
              ease: "easeInOut" as const,
            },
          };

  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center",
        className,
      )}
    >
      {/* ceiling mount */}
      <div
        className="absolute top-0 h-2 w-10 rounded-b-md"
        style={{ background: "linear-gradient(90deg, #0a0b0d, #2b3037 45%, #0c0d10)" }}
      />

      {/* Everything below swings from the ceiling mount, cord included. */}
      <motion.div
        className="relative flex flex-col items-center"
        style={{ rotate: sway, transformOrigin: "50% 0%" }}
      >
        {/* the cord */}
        <div
          className="w-px"
          style={{
            height: LAMP_WIRE_PX,
            background: "linear-gradient(to bottom, #1c2026, #3a414b)",
          }}
        />

        <div className="relative" style={{ width: SHADE_W, height: SHADE_H, marginTop: -6 }}>
          {/* dome — clicking it is a pointer shortcut to the chain's switch */}
          <div
            aria-hidden
            onClick={() => onToggle(!lit)}
            className="pointer-events-auto absolute inset-0 cursor-pointer"
          >
            {/* bloom around the mouth: a faint ember off, full glow on */}
            <motion.div
              className="pointer-events-none absolute rounded-[50%] blur-2xl"
              style={{
                left: "50%",
                x: "-50%",
                top: RIM_Y - 34,
                width: SHADE_W * 0.95,
                height: 70,
                background: "hsl(var(--lamp-glow) / 0.55)",
              }}
              {...glow(0.9, 0.35)}
            />

            <svg
              width={SHADE_W}
              height={SHADE_H}
              viewBox="0 0 160 100"
              fill="none"
              aria-hidden
              className="relative z-10 overflow-visible"
            >
              <defs>
                {/* brushed graphite: a soft vertical specular band */}
                <linearGradient id={metalId} x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor="#050607" />
                  <stop offset="0.22" stopColor="#171a1f" />
                  <stop offset="0.4" stopColor="#3b424c" />
                  <stop offset="0.52" stopColor="#1d2127" />
                  <stop offset="0.8" stopColor="#0c0e11" />
                  <stop offset="1" stopColor="#040505" />
                </linearGradient>
                <linearGradient id={sheenId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#ffffff" stopOpacity="0.14" />
                  <stop offset="0.5" stopColor="#ffffff" stopOpacity="0" />
                </linearGradient>
                <radialGradient id={mouthId} cx="0.5" cy="0.5" r="0.5">
                  <stop offset="0" style={{ stopColor: "hsl(var(--lamp))" }} />
                  <stop offset="0.55" style={{ stopColor: "hsl(var(--lamp-glow))", stopOpacity: 0.6 }} />
                  <stop offset="1" style={{ stopColor: "hsl(var(--lamp-glow))", stopOpacity: 0 }} />
                </radialGradient>
              </defs>

              {/* neck */}
              <rect x="72" y="6" width="16" height="13" rx="3" fill={`url(#${metalId})`} stroke="rgb(255 255 255 / 0.08)" />
              {/* dome */}
              <path
                d="M10 82 C10 44 42 16 80 16 C118 16 150 44 150 82 Z"
                fill={`url(#${metalId})`}
                stroke="rgb(255 255 255 / 0.1)"
                strokeWidth="0.8"
              />
              <path d="M10 82 C10 44 42 16 80 16 C118 16 150 44 150 82 Z" fill={`url(#${sheenId})`} />
              {/* the lip catches the bulb's light from below */}
              <motion.path
                d="M11 82 L149 82"
                stroke="hsl(var(--lamp))"
                strokeWidth="1.3"
                strokeLinecap="round"
                {...glow(0.95, 0.5)}
              />
              {/* the open mouth of the dome, glowing */}
              <motion.ellipse cx="80" cy="83" rx="66" ry="5.5" fill={`url(#${mouthId})`} {...glow(1, 0.8)} />
              {/* the bulb, just visible below the rim */}
              <motion.ellipse
                cx="80"
                cy="84.5"
                rx="10"
                ry="5"
                style={{ fill: "hsl(210 100% 97%)" }}
                {...glow(1, 1)}
              />
            </svg>
          </div>

          {/* Pull chain, hanging off the rim beside the bulb. Positioned with
              motion's own `x` so the `y` spring's inline transform cannot
              silently replace a translate class and knock it off the rim. */}
          <motion.div
            style={
              reduced
                ? { top: RIM_Y - 2, x: "-50%" }
                : { top: RIM_Y - 2, x: "-50%", y: chainY }
            }
            className="pointer-events-auto absolute left-[calc(50%+46px)]"
          >
            <motion.div
              style={{
                ...(reduced ? {} : { scaleY: chainStretch, transformOrigin: "top" }),
                background:
                  "radial-gradient(circle, rgb(190 200 212 / 0.55) 1px, transparent 1.4px) 0 0 / 3px 5px repeat-y",
              }}
              className="mx-auto h-16 w-[3px]"
            />
            <button
              type="button"
              role="switch"
              aria-checked={lit}
              aria-label={lit ? "Turn the lamp off" : "Turn the lamp on"}
              onPointerDown={(e) => {
                if (reduced) return;
                e.preventDefault();
                setDragging(true);
              }}
              onClick={() => {
                // Fires for keyboard activation and for taps that never became
                // a drag. `dragging` is already false by release() here.
                if (!dragging) onToggle(!lit);
              }}
              className={cn(
                "mx-auto block size-3.5 cursor-grab touch-none rounded-full transition-shadow duration-500 active:cursor-grabbing",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--lamp)/0.6)]",
              )}
              style={{
                background: "radial-gradient(circle at 35% 30%, #d7dde5, #59616c 55%, #1d2126)",
                boxShadow: lit
                  ? "0 0 10px hsl(var(--lamp-glow) / 0.55)"
                  : "0 1px 2px rgb(0 0 0 / 0.6)",
              }}
            />
            {/* Held back a few seconds, and faint: the lamp should be the
                first thing noticed, the instruction only if it is needed. */}
            <motion.span
              className="pointer-events-none absolute left-full top-full ml-3 -mt-3 select-none whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.2em] text-ink-tertiary"
              initial={{ opacity: 0 }}
              animate={{ opacity: lit ? 0 : 0.5 }}
              transition={{ duration: lit ? 0.3 : 1.4, delay: lit ? 0 : 2.5 }}
            >
              pull the chain
            </motion.span>
          </motion.div>
        </div>
      </motion.div>
    </div>
  );
}

/** Deterministic scatter for the dust — Math.random would differ between the
 *  server render and hydration. */
const MOTES = Array.from({ length: 26 }, (_, i) => {
  const r = (n: number) => {
    const v = Math.sin((i + 1) * n) * 10000;
    return v - Math.floor(v);
  };
  return {
    left: 34 + r(12.9898) * 32,
    top: 6 + r(78.233) * 86,
    size: 0.8 + r(37.719) * 1.6,
    drift: (r(93.989) - 0.5) * 26,
    duration: 8 + r(15.137) * 8,
    delay: r(51.43) * 6,
  };
});

const BEAM_CORE = "polygon(44% 0%, 56% 0%, 86% 100%, 14% 100%)";

/**
 * The beam. Pure CSS: a WebGL light for one lamp would be an entire renderer
 * for an effect a few gradients do better.
 */
export function LampLight({
  lit,
  sway,
  className,
}: {
  lit: boolean;
  sway: MotionValue<number>;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const flicker = lit && !reduced;

  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 z-[5] flex justify-center overflow-hidden",
        className,
      )}
    >
      {/* Rotates about the ceiling mount, the same pivot as the lamp. */}
      <motion.div
        className="relative shrink-0"
        style={{
          rotate: sway,
          transformOrigin: `50% -${BEAM_TOP_PX}px`,
          marginTop: BEAM_TOP_PX,
          width: "min(1100px, 140vw)",
          height: "min(880px, 96vh)",
        }}
        initial={false}
        animate={{ opacity: lit ? (flicker ? SWITCH_ON.opacity : 1) : 0 }}
        transition={
          flicker
            ? { duration: SWITCH_ON.duration, times: SWITCH_ON.times }
            : { duration: 0.45 }
        }
      >
        {/* Soft outer beam. The blur sits on a wrapper *outside* the clip:
            on one element the clip runs after the filter and cuts the blur
            back to a hard edge. */}
        <div className="absolute inset-0" style={{ filter: "blur(26px)" }}>
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(to bottom, hsl(var(--lamp) / 0.16), hsl(var(--lamp-glow) / 0.045) 58%, transparent)",
              clipPath: "polygon(43% 0%, 57% 0%, 98% 100%, 2% 100%)",
            }}
          />
        </div>
        {/* bright core */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(58% 90% at 50% 0%, hsl(var(--lamp) / 0.2), transparent 76%)",
            clipPath: BEAM_CORE,
          }}
        />
        {/* Light shafts: faint streaks that drift, the way a beam looks in a
            dusty room. Masked so they fade out before the floor. */}
        {!reduced && (
          <div
            className="lamp-rays absolute inset-0"
            style={{
              clipPath: BEAM_CORE,
              maskImage: "linear-gradient(to bottom, black, transparent 78%)",
              WebkitMaskImage: "linear-gradient(to bottom, black, transparent 78%)",
            }}
          />
        )}
        {/* pool of light where the beam lands */}
        <div
          className="absolute left-1/2 top-[40%] h-[50%] w-[72%] -translate-x-1/2 rounded-[50%]"
          style={{
            background: "radial-gradient(closest-side, hsl(var(--lamp) / 0.1), transparent)",
          }}
        />

        {/* dust drifting through the light; mounted only while lit */}
        {lit && !reduced && (
          <div className="absolute inset-0" style={{ clipPath: BEAM_CORE }}>
            {MOTES.map((m, i) => (
              <motion.span
                key={i}
                className="absolute rounded-full"
                style={{
                  left: `${m.left}%`,
                  top: `${m.top}%`,
                  width: m.size,
                  height: m.size,
                  background: "hsl(var(--lamp))",
                  boxShadow: "0 0 5px hsl(var(--lamp-glow) / 0.9)",
                }}
                animate={{ y: [0, -40], x: [0, m.drift], opacity: [0, 0.8, 0] }}
                transition={{
                  duration: m.duration,
                  delay: m.delay,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
              />
            ))}
          </div>
        )}
      </motion.div>
    </div>
  );
}
