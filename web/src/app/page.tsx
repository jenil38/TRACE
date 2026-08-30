import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/primitives/button";
import { Wordmark } from "@/components/layout/mark";
import { BRAND } from "@/lib/brand";
import { FieldCanvas } from "@/components/field/field-canvas";
import { Hero } from "@/components/landing/hero";
import { Narrative } from "@/components/landing/narrative";
import {
  ArchitectureSection,
  CtaSection,
  EvaluationSection,
  SecuritySection,
} from "@/components/landing/sections";

export default function LandingPage() {
  return (
    <div className="relative min-h-dvh overflow-x-clip">
      {/* Same field as the product, at full intensity: this is the one place
          the environment is allowed to be the subject rather than the room. */}
      <FieldCanvas intensity={1} />

      <div className="relative z-10">
        {/* Navigation stays deliberately small. The reference carries two
            controls total; this carries three plus the mark, because a product
            a recruiter has 20 seconds for cannot hide its own entry point. */}
        <header className="sticky top-0 z-40 border-b border-line-subtle/60 bg-base/60 backdrop-blur-xl">
          <div className="mx-auto flex h-14 max-w-[92rem] items-center gap-3 px-5 lg:px-10">
            <Link href="/" aria-label={`${BRAND.name} home`}>
              <Wordmark />
            </Link>
            <div className="flex-1" />
            <nav aria-label="Sections" className="hidden items-center gap-6 lg:flex">
              {[
                ["How it works", "#narrative"],
                ["Architecture", "#architecture"],
                ["Evaluation", "#evaluation"],
                ["Security", "#security"],
              ].map(([label, href]) => (
                <a
                  key={href}
                  href={href}
                  className="font-mono text-2xs uppercase tracking-[0.1em] text-ink-tertiary transition-colors hover:text-ink"
                >
                  {label}
                </a>
              ))}
            </nav>
            <Button asChild size="sm" variant="primary">
              <Link href="/command-center">
                Enter {BRAND.name}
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

        <footer className="border-t border-line-subtle">
          <div className="mx-auto flex max-w-[92rem] flex-col gap-3 px-5 py-8 lg:flex-row lg:items-center lg:px-10">
            <p className="max-w-2xl text-2xs leading-relaxed text-ink-tertiary">
              Portfolio project. All case data, names, policies, registrations
              and amounts are fictional. Figures shown are values the real
              pipeline produced on the seeded demo case — no performance claim
              is made, because none has been measured at a scale that would
              support one.
            </p>
            <div className="flex-1" />
            <p className="shrink-0 font-mono text-2xs text-ink-tertiary">
              Next.js · FastAPI · PostgreSQL · pgvector · Three.js
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
