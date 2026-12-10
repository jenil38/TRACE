"use client";

import * as React from "react";
import Link from "next/link";
import { motion, useTransform } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { EASE, SPATIAL } from "@/lib/motion";
import { Button } from "@/components/primitives/button";
import { useScrollProgress } from "@/components/motion/scroll";
import { usePrefersReducedMotion } from "@/hooks";
import { BRAND, BRAND_RATIONALE } from "@/lib/brand";

/**
 * The opening frame.
 *
 * Composed as a slate rather than a landing hero: film edges top and bottom, a
 * strip of production metadata with a running timecode, the statement set in
 * the display serif, and the pipeline printed along the bottom like the
 * optical soundtrack down the edge of a strip.
 *
 * The headline is one sentence in two registers. The roman is the claim; the
 * italic word is what the whole product exists to earn. That is the entire
 * typographic idea of the system in one line, which is why the hero carries no
 * other colour and no illustration.
 *
 * The environment behind this is the shared `FieldCanvas` plus `Atmosphere` -
 * the hero mounts no canvas of its own. That is the fix for the page
 * previously running two WebGL contexts at once: browsers evict the oldest
 * when a page holds too many, which showed up as a scene silently going blank
 * rather than as an error.
 */

/** The seven stages, printed along the bottom edge. Real stage names from the
 *  pipeline, in the order a document actually moves through them. */
const CHAIN = [
  "intake",
  "ocr",
  "layout",
  "chunk",
  "embed",
  "retrieve",
  "cite",
] as const;

/**
 * A running timecode, in the broadcast HH:MM:SS:FF form.
 *
 * Written straight to the DOM through a ref rather than held in state. At 24
 * frames a second a `setState` here would re-render the hero twenty-four times
 * a second for a decoration; a `textContent` write costs nothing and never
 * touches the reconciler. It starts from zero on both server and client, so
 * there is nothing for hydration to disagree about.
 */
function Timecode({ reduced }: { reduced: boolean }) {
  const ref = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    if (reduced) return;
    const started = performance.now();
    let raf = 0;
    let lastFrame = -1;

    const pad = (n: number) => String(n).padStart(2, "0");
    const tick = () => {
      const elapsed = (performance.now() - started) / 1000;
      const frame = Math.floor(elapsed * 24);
      if (frame !== lastFrame && ref.current) {
        lastFrame = frame;
        const f = frame % 24;
        const s = Math.floor(elapsed) % 60;
        const m = Math.floor(elapsed / 60) % 60;
        ref.current.textContent = `00:${pad(m)}:${pad(s)}:${pad(f)}`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduced]);

  return (
    <span ref={ref} className="tabular text-accent/80">
      00:00:00:00
    </span>
  );
}

export function Hero() {
  const reduced = usePrefersReducedMotion();
  const { ref, progress } = useScrollProgress<HTMLElement>(
    ["start start", "end start"],
    { smooth: true },
  );

  // The frame dissolves rather than scrolling away: opacity, a touch of blur,
  // and a slow push in. A hero that slides upward competes with the beat
  // arriving underneath it; one that fades back hands over.
  const opacity = useTransform(progress, [0, 0.72], [1, 0]);
  const blur = useTransform(progress, [0, 0.72], ["blur(0px)", "blur(9px)"]);
  const scale = useTransform(progress, [0, 1], [1, 1.07]);

  return (
    <section
      ref={ref}
      className="relative isolate flex min-h-[100svh] flex-col justify-center overflow-hidden"
    >
      {/* Film edges: sprocket perforations running along the very top and
          bottom of the frame, behind the slate and the optical track. */}
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 z-20 h-1.5 bg-sprocket opacity-25"
      />
      <span
        aria-hidden
        className="absolute inset-x-0 bottom-0 z-20 h-1.5 bg-sprocket opacity-25"
      />

      {/* Slate: the strip of production metadata across the top. */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: SPATIAL.approach, ease: EASE.out }}
        className="absolute inset-x-0 top-1.5 z-10 border-b border-line-subtle/70 bg-sunken/30 backdrop-blur-[2px]"
      >
        <div className="mx-auto flex max-w-[92rem] items-center gap-4 px-5 py-2.5 font-mono text-[9px] uppercase tracking-[0.24em] text-ink-tertiary lg:px-10">
          <span className="text-accent">{BRAND.name}</span>
          <span className="hidden sm:inline">{BRAND.descriptor}</span>
          <span aria-hidden className="hidden h-2.5 w-px bg-line sm:inline-block" />
          <Timecode reduced={reduced} />
          <span className="flex-1" />
          <span className="hidden md:inline">Reel 01</span>
          <span aria-hidden className="hidden h-2.5 w-px bg-line md:inline-block" />
          <span>All data fictional</span>
        </div>
      </motion.div>

      <motion.div
        style={reduced ? undefined : { opacity, filter: blur, scale }}
        className="mx-auto w-full max-w-[92rem] px-5 py-36 lg:px-10"
      >
        <div className="relative">
          {/* Marginalia: the line numbering of a transcript or a statute. It is
              the one decoration on the page, and it is a functional form -
              numbered lines exist so two people can refer to the same words. */}
          <div
            aria-hidden
            className="pointer-events-none absolute -left-7 top-2 hidden select-none flex-col gap-[0.68em] font-mono text-[9px] leading-none text-ink-disabled lg:flex"
          >
            {["01", "02", "03"].map((n) => (
              <span key={n}>{n}</span>
            ))}
          </div>

          <h1 className="max-w-[15ch] font-display text-[clamp(3.3rem,8.4vw,7.6rem)] leading-[0.9] tracking-[-0.03em] text-ink">
            {/* Each line dissolves up through a blur, staggered. A mask reveal
                would be a curtain; this is a projector finding focus. */}
            {["Turn fragmented", "evidence into"].map((line, i) => (
              <motion.span
                key={line}
                className="block"
                initial={{ opacity: 0, y: 18, filter: "blur(11px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                transition={{
                  duration: SPATIAL.settle,
                  ease: EASE.out,
                  delay: 0.14 + i * 0.13,
                }}
              >
                {line}
              </motion.span>
            ))}
            <motion.span
              className="relative block"
              initial={{ opacity: 0, y: 18, filter: "blur(11px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.4 }}
            >
              <span className="relative italic text-accent">
                defensible
                {/* The word glows, faintly. It is the only lit object in the
                    composition, which is the point being made. */}
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 -z-10 blur-2xl"
                  style={{ background: "hsl(var(--accent) / 0.16)" }}
                />
              </span>{" "}
              decisions.
            </motion.span>
          </h1>

          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: SPATIAL.drift, ease: EASE.out, delay: 0.56 }}
            className="rule-brass mt-12 w-full max-w-2xl origin-left"
          />

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.64 }}
            className="mt-7 max-w-xl text-md leading-relaxed text-ink-secondary text-pretty"
          >
            {BRAND_RATIONALE} Evidence-grounded investigation, retrieval and
            human review, where the system declines when the evidence does not
            support an answer.
          </motion.p>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.72 }}
            className="mt-11 flex flex-wrap items-center gap-3"
          >
            <Button asChild size="lg" variant="primary">
              <Link href="/command-center">
                Open the workspace
                <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href="#narrative">See how it works</a>
            </Button>
          </motion.div>
        </div>
      </motion.div>

      {/* The optical track: the pipeline printed along the bottom edge. */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: SPATIAL.drift, ease: EASE.out, delay: 0.95 }}
        className="absolute inset-x-0 bottom-1.5 z-10 border-t border-line-subtle/70 bg-sunken/30 backdrop-blur-[2px]"
      >
        <div className="mx-auto flex max-w-[92rem] items-center gap-3 overflow-x-auto px-5 py-3 scrollbar-none lg:px-10">
          {CHAIN.map((stage, i) => (
            <React.Fragment key={stage}>
              {i > 0 && (
                <span aria-hidden className="h-px w-4 shrink-0 bg-line sm:w-7" />
              )}
              <a
                href="#narrative"
                className="shrink-0 font-mono text-[9px] uppercase tracking-[0.24em] text-ink-tertiary transition-colors hover:text-accent"
              >
                <span className="mr-1.5 text-ink-disabled">
                  {String(i + 1).padStart(2, "0")}
                </span>
                {stage}
              </a>
            </React.Fragment>
          ))}
          <span className="flex-1" />
          <span className="hidden shrink-0 font-mono text-[9px] uppercase tracking-[0.24em] text-ink-disabled lg:inline">
            scroll
          </span>
        </div>
      </motion.div>
    </section>
  );
}
