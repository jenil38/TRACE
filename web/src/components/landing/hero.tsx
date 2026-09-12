"use client";

import * as React from "react";
import Link from "next/link";
import { motion, useTransform } from "framer-motion";
import { ArrowRight, ChevronDown } from "lucide-react";
import { DUR, EASE, SPATIAL } from "@/lib/motion";
import { Button } from "@/components/primitives/button";
import { useScrollProgress } from "@/components/motion/scroll";
import { usePrefersReducedMotion } from "@/hooks";
import { BRAND } from "@/lib/brand";

/**
 * The opening.
 *
 * The environment behind this is the shared `FieldCanvas` - the hero does not
 * mount a canvas of its own. That is the fix for the page previously running
 * two WebGL contexts at once: one for the hero constellation and one further
 * down. Browsers evict the oldest context when a page holds too many, which
 * showed up as a scene silently going blank rather than as any error.
 *
 * The composition follows the reference's restraint: a small amount of type,
 * held low-contrast except for the headline, and almost no chrome. Everything
 * else the page has to say is said by the seven beats underneath.
 */

const HEADLINE = ["Turn fragmented evidence", "into defensible decisions."];

export function Hero() {
  const reduced = usePrefersReducedMotion();
  const { ref, progress } = useScrollProgress<HTMLElement>(
    ["start start", "end start"],
    { smooth: true },
  );

  // The hero recedes as the first beat arrives, rather than simply scrolling
  // away - the page reads as one continuous space instead of stacked sections.
  const y = useTransform(progress, [0, 1], ["0%", "18%"]);
  const opacity = useTransform(progress, [0, 0.75], [1, 0]);
  const scale = useTransform(progress, [0, 1], [1, 0.96]);

  return (
    <section
      ref={ref}
      className="relative isolate flex min-h-[100svh] items-center overflow-hidden"
    >
      <motion.div
        style={reduced ? undefined : { y, opacity, scale }}
        className="mx-auto w-full max-w-[92rem] px-5 py-28 lg:px-10"
      >
        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: SPATIAL.approach, ease: EASE.out }}
          className="label-micro mb-7 flex items-center gap-2"
        >
          <span className="inline-block size-1.5 rounded-full bg-accent" aria-hidden />
          {BRAND.name} · {BRAND.descriptor}
        </motion.p>

        <h1 className="max-w-[21ch] font-display text-[clamp(2.35rem,5.6vw,4.4rem)] font-semibold leading-[0.98] tracking-[-0.042em] text-ink">
          {HEADLINE.map((line, i) => (
            <span key={line} className="block overflow-hidden">
              <motion.span
                className="block"
                initial={{ y: "110%" }}
                animate={{ y: "0%" }}
                transition={{
                  duration: SPATIAL.settle,
                  ease: EASE.out,
                  delay: 0.1 + i * 0.11,
                }}
              >
                {i === 1 ? (
                  <>
                    into{" "}
                    <span className="text-accent">defensible</span> decisions.
                  </>
                ) : (
                  line
                )}
              </motion.span>
            </span>
          ))}
        </h1>

        <motion.p
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.38 }}
          className="mt-7 max-w-lg text-md leading-relaxed text-ink-secondary text-pretty"
        >
          Evidence-grounded investigation, retrieval and human review - where
          every answer cites the page it came from, and the system declines when
          the evidence does not support one.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.48 }}
          className="mt-10 flex flex-wrap items-center gap-3"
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

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: DUR.deliberate, delay: 0.9 }}
          className="mt-12 max-w-md font-mono text-2xs leading-relaxed text-ink-tertiary"
        >
          Every document in the demo is generated at seed time and processed
          through the real pipeline - extraction, OCR, chunking, embedding and
          retrieval all actually run. All data is fictional.
        </motion.p>
      </motion.div>

      {/* Scroll affordance. The page is a sequence; it has to say so. */}
      <motion.a
        href="#narrative"
        aria-label="Skip to how it works"
        initial={{ opacity: 0 }}
        animate={{ opacity: reduced ? 1 : [0, 1, 1, 0.4, 1] }}
        transition={
          reduced
            ? { duration: DUR.base }
            : { duration: 4, delay: 1.4, repeat: Infinity, ease: "easeInOut" }
        }
        className="absolute inset-x-0 bottom-8 mx-auto flex w-fit items-center gap-2 rounded-full border border-line bg-surface-2/70 px-3 py-1.5 font-mono text-2xs text-ink-tertiary backdrop-blur-[8px] transition-colors hover:text-ink"
      >
        <ChevronDown className="size-3" />
        seven steps, one case
      </motion.a>
    </section>
  );
}
