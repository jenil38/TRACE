import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/primitives/button";
import { Wordmark } from "@/components/layout/mark";
import { BRAND } from "@/lib/brand";
import { FieldCanvas } from "@/components/field/field-canvas";
import { Atmosphere } from "@/components/landing/atmosphere";
import { SmoothScroll } from "@/components/motion/smooth-scroll";
import { Hero } from "@/components/landing/hero";
import { Narrative } from "@/components/landing/narrative";
import {
  ArchitectureSection,
  CtaSection,
  EvaluationSection,
  SecuritySection,
} from "@/components/landing/sections";

const SECTIONS = [
  ["How it works", "#narrative"],
  ["Architecture", "#architecture"],
  ["Evaluation", "#evaluation"],
  ["Security", "#security"],
] as const;

export default function LandingPage() {
  return (
    <div className="relative min-h-dvh overflow-x-clip">
      {/* Same room as the product, at full intensity: this is the one place the
          environment is allowed to be the subject rather than the setting.
          `Atmosphere` adds the moving light, the lens flare and the dust that
          the product deliberately does without. */}
      <FieldCanvas intensity={1} />
      <Atmosphere />
      {/* Interpolates the scroll offset, which smooths both the page and the
          hero and scene animations that are sampled from it. */}
      <SmoothScroll />

      <div className="relative z-10">
        {/* Navigation stays deliberately small. The reference carries two
            controls total; this carries the sections plus the mark, because a
            product a recruiter has 20 seconds for cannot hide its entry point. */}
        <header className="sticky top-0 z-40 border-b border-line-subtle/70 bg-base/70 backdrop-blur-xl">
          <div className="mx-auto flex h-topbar max-w-[92rem] items-center gap-3 px-5 lg:px-10">
            <Link href="/" aria-label={`${BRAND.name} home`}>
              <Wordmark size="sm" />
            </Link>
            <div className="flex-1" />
            <nav aria-label="Sections" className="hidden items-center lg:flex">
              {SECTIONS.map(([label, href]) => (
                <a
                  key={href}
                  href={href}
                  className="px-3.5 font-mono text-[9px] uppercase tracking-[0.22em] text-ink-tertiary transition-colors hover:text-accent"
                >
                  {label}
                </a>
              ))}
            </nav>
            <span aria-hidden className="mx-2 hidden h-4 w-px bg-line lg:block" />
            <Button asChild size="sm" variant="primary">
              <Link href="/command-center">
                Enter
                <ArrowRight />
              </Link>
            </Button>
          </div>
        </header>

        <main id="main">
          <Hero />

          {/* The seven beats. The product argues for itself by performing the
              pipeline rather than describing it in feature cards. */}
          <Narrative />

          {/* What remains of the prose sections. The narrative covers *what*
              happens; these three cover the questions a technical reader asks
              afterwards, and they are kept because a scroll story alone does
              not answer "how is this built" or "how do you know it works". */}
          <div id="architecture">
            <ArchitectureSection />
          </div>
          <div id="evaluation">
            <EvaluationSection />
          </div>
          <div id="security">
            <SecuritySection />
          </div>
          <CtaSection />
        </main>

        <footer className="border-t border-line-subtle bg-sunken/40">
          <div className="mx-auto max-w-[92rem] px-5 py-10 lg:px-10">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
              <Wordmark descriptor />
              <div className="flex-1" />
              <p className="max-w-xl text-2xs leading-relaxed tracking-normal text-ink-tertiary">
                Portfolio project. All case data, names, policies, registrations
                and amounts are fictional. Figures shown are values the real
                pipeline produced on the seeded demo case: no performance claim
                is made, because none has been measured at a scale that would
                support one.
              </p>
            </div>

            <div className="mt-8 flex flex-col gap-3 border-t border-line-subtle pt-5 sm:flex-row sm:items-center">
              <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-ink-disabled">
                Next.js · FastAPI · PostgreSQL · pgvector · Three.js
              </p>
              <span className="flex-1" />
              <span
                aria-hidden
                className="hidden h-2 w-32 bg-sprocket opacity-30 sm:block"
              />
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
