"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  Boxes,
  Database,
  Layers,
  Quote,
  Workflow,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Reveal } from "@/components/motion/primitives";
import { Button } from "@/components/primitives/button";

/**
 * A chapter of the document.
 *
 * Numbered, opened by a brass rule, and titled in the display serif. The
 * number is not decoration: these three sections answer the three questions a
 * technical reader asks in order, and numbering them says the page knows that.
 */
function Section({
  index,
  eyebrow,
  title,
  lede,
  children,
  className,
}: {
  index: string;
  eyebrow: string;
  title: React.ReactNode;
  lede?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("border-b border-line-subtle", className)}>
      <div className="mx-auto max-w-[100rem] px-5 py-24 lg:px-10">
        <Reveal>
          <div className="mb-6 flex items-center gap-4">
            <span className="font-mono text-2xs tracking-[0.2em] text-accent">
              {index}
            </span>
            <span className="label-micro">{eyebrow}</span>
            <span aria-hidden className="rule-brass h-px flex-1 opacity-40" />
          </div>
          <h2 className="max-w-[20ch] font-display text-[clamp(2rem,4vw,3.4rem)] leading-[1.02] tracking-[-0.022em] text-ink">
            {title}
          </h2>
          {lede && (
            <p className="mt-6 max-w-2xl text-base leading-relaxed text-ink-secondary text-pretty">
              {lede}
            </p>
          )}
        </Reveal>
        {children && <div className="mt-14">{children}</div>}
      </div>
    </section>
  );
}

const LAYERS = [
  {
    icon: Boxes,
    label: "Client",
    tech: "Next.js · React 19 · TypeScript · R3F",
    detail:
      "Server Components for the shell, client islands for interaction. The three.js bundle is never in any route's initial payload and is never fetched on mobile.",
  },
  {
    icon: Workflow,
    label: "API",
    tech: "FastAPI · JWT · RBAC · SSE",
    detail:
      "Modular monolith with four enforced package boundaries. Audit events are written in the same transaction as the state change they describe - no outbox, no drift.",
  },
  {
    icon: Layers,
    label: "Workers",
    tech: "Database-backed queue · Tesseract/RapidOCR · layout analysis",
    detail:
      "A separate worker process so CPU-bound ingestion never competes with request handling. Every stage is separately retryable and idempotent by (document_id, stage), so a re-run never duplicates chunks.",
  },
  {
    icon: Database,
    label: "Data",
    tech: "PostgreSQL · pgvector · SQLite (local)",
    detail:
      "One datastore for state and vectors. The ledger has UPDATE and DELETE revoked at the database role level - integrity is not left to the ORM.",
  },
];

export function ArchitectureSection() {
  return (
    <Section
      index="01"
      eyebrow="Architecture"
      title={
        <>
          Engineered, <span className="italic text-accent">not assembled.</span>
        </>
      }
      lede="The whole system is designed around one rule: it must be possible, months later, to reconstruct exactly why a decision was made and on what evidence."
    >
      <div className="grid gap-px border border-line-subtle bg-line-subtle lg:grid-cols-4">
        {LAYERS.map((l, i) => (
          <Reveal
            key={l.label}
            delay={i * 0.05}
            className="group relative bg-surface-1/80 p-6 transition-colors duration-base hover:bg-surface-2"
          >
            {/* the layer's index, set as a tab number on the plate */}
            <span className="absolute right-5 top-5 font-mono text-2xs text-ink-disabled">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span
              aria-hidden
              className="absolute inset-x-0 top-0 h-px bg-accent opacity-0 transition-opacity duration-base group-hover:opacity-70"
            />
            <div className="flex items-center gap-2.5">
              <l.icon className="size-4 text-accent" />
              <h3 className="font-display text-lg leading-none text-ink">{l.label}</h3>
            </div>
            <p className="mt-3 font-mono text-[10px] uppercase leading-relaxed tracking-[0.1em] text-ink-tertiary">
              {l.tech}
            </p>
            <span aria-hidden className="mt-4 block h-px w-8 bg-accent/40" />
            <p className="mt-4 text-xs leading-relaxed text-ink-secondary">
              {l.detail}
            </p>
          </Reveal>
        ))}
      </div>

      <Reveal delay={0.2}>
        <div className="mt-px grid gap-px border border-line-subtle bg-line-subtle md:grid-cols-3">
          {[
            [
              "Hybrid retrieval, always",
              "Dense-only retrieval fails on the exact tokens that matter here: policy numbers, VINs, invoice numbers, clause references. Dense top-50 and lexical top-50 are fused by reciprocal rank, then reranked.",
            ],
            [
              "Conditional OCR",
              "Running OCR on a born-digital PDF destroys quality. The gate is text-layer coverage; mixed pages have only their empty regions OCR'd and merged back by bounding box.",
            ],
            [
              "Heading/clause-aware chunking",
              "Naive fixed-window chunking is the biggest cause of bad citations. Table rows and numbered clauses are hard boundaries, and every chunk keeps its page and source provenance so a citation reopens the exact page with the chunk highlighted.",
            ],
          ].map(([t, d]) => (
            <div key={t} className="bg-surface-1/60 p-6">
              <h4 className="font-display text-md leading-snug text-ink">{t}</h4>
              <p className="mt-3 text-xs leading-relaxed text-ink-secondary">{d}</p>
            </div>
          ))}
        </div>
      </Reveal>
    </Section>
  );
}

/* ------------------------------------------------------------ evaluation -- */

/**
 * What the evaluation harness measures.
 *
 * This section previously rendered four hardcoded numbers - groundedness 0.95,
 * citation precision 0.93, hit@8 0.92, false escalation 0.15 - in a grid with
 * pass indicators, under the heading "Gates that block a release". Every one of
 * those was invented, `value` was set equal to `gate` so the check always
 * passed, and no CI job runs the harness, so nothing blocked any release.
 *
 * Describing the method is honest and is the part that is actually interesting.
 * The real numbers are computed per run in the Evaluation Lab, against a
 * labelled set, and shown there with their sample sizes - which is the only
 * place a number means anything.
 */
const EVALUATION_METHOD: [string, string][] = [
  [
    "Graded against a labelled set",
    "Recall@K, Precision@K, MRR and hit rate are computed by running each question through the real retrieval path and comparing against gold labels. Gold labels reference documents rather than chunks, so the same set stays valid when the chunking strategy changes.",
  ],
  [
    "Answer quality, separately",
    "Citation correctness and faithfulness are graded independently of retrieval, so a good answer built on a lucky retrieval and a bad answer built on a good one are distinguishable.",
  ],
  [
    "Questions the evidence cannot answer",
    "The set includes questions with no supporting evidence. Correctly declining scores as a pass - a system that always answers is not measurable on its refusals.",
  ],
  [
    "Unmeasurable is not zero",
    "A metric with no sample is reported unavailable with the reason, never as 0.00. A zero reads as a catastrophic score; “no retrieval ran in this window” reads as what it is.",
  ],
];

export function EvaluationSection() {
  return (
    <Section
      index="02"
      eyebrow="Evaluation"
      title={
        <>
          Measured, <span className="italic text-accent">not asserted.</span>
        </>
      }
      lede="The harness grades retrieval and answer quality against a labelled evaluation set. Results are produced per run and shown with their sample sizes in the Evaluation Lab - there are no published scores here, because a number without the run behind it is decoration."
    >
      <div className="grid gap-px border border-line-subtle bg-line-subtle sm:grid-cols-2">
        {EVALUATION_METHOD.map(([label, body], i) => (
          <Reveal
            key={label}
            delay={i * 0.04}
            className="group relative bg-surface-1/70 p-6 transition-colors duration-base hover:bg-surface-2"
          >
            <span
              aria-hidden
              className="absolute inset-y-6 left-0 w-px bg-accent opacity-0 transition-opacity duration-base group-hover:opacity-60"
            />
            <p className="font-display text-md leading-snug text-ink">{label}</p>
            <p className="mt-3 text-2xs leading-relaxed tracking-normal text-ink-tertiary">
              {body}
            </p>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------- security -- */

/**
 * Security claims, audited against the code.
 *
 * Four statements were removed from this list because nothing implements them:
 * a nightly rolling hash chain, hash checkpoints, a provenance export bundle,
 * and retention hard-deletion at expiry (the retention endpoint previews what
 * *would* be removed and never executes). A fifth - "every query is scoped by
 * organisation at the repository layer" - was actively false: global retrieval
 * filtered by case and not by tenant, so a search without a case id pooled
 * candidates across organisations. That is fixed and regression-tested, and the
 * claim below now describes where the scoping actually lives.
 */
const SECURITY = [
  [
    "Append-only ledger",
    "On PostgreSQL, UPDATE and DELETE on both event tables - the case ledger and the security log - are rejected by a trigger installed in the migration. Every state change appends a row; nothing edits one.",
  ],
  [
    "Denormalised actors",
    "Every event stores the actor's display label at the time it happened. A rename or a deletion later cannot silently rewrite who did what.",
  ],
  [
    "Tenant isolation",
    "Retrieval filters on organisation before anything else, and resource lookups return 404 rather than 403 across tenants so an identifier cannot confirm a record exists. Two-organisation tests assert it.",
  ],
  [
    "Prompt injection",
    "Document text is untrusted input: delimited, never concatenated into the instruction block, and the model holds no tools during summarisation. Instructions found inside evidence are reported, not followed.",
  ],
  [
    "Grounding is structural",
    "A generated sentence survives only if it is contained in the chunk it cites, or clears a lexical-overlap check whose numbers all appear in the source. This is a heuristic support check, not entailment - it is strong against invented figures and will not catch a paraphrased contradiction.",
  ],
  [
    "Retention, previewed",
    "The retention endpoint reports exactly what a run would remove and never executes it. Destructive expiry is an operational job with its own approval, not a button on an admin page.",
  ],
];

export function SecuritySection() {
  return (
    <Section
      index="03"
      eyebrow="Security & auditability"
      title={
        <>
          Built to be <span className="italic text-accent">examined.</span>
        </>
      }
      lede="Compliance is not a feature bolted on at the end. It is the constraint that produced the data model."
    >
      {/* Set as a numbered schedule rather than a card grid: these are clauses,
          and clauses are read down a page with a rule between them. */}
      <div className="grid md:grid-cols-2 xl:grid-cols-3">
        {SECURITY.map(([t, d], i) => (
          <Reveal
            key={t}
            delay={i * 0.04}
            className="border-t border-line-subtle py-6 pr-8 xl:pr-12"
          >
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-2xs tracking-[0.16em] text-accent">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h3 className="font-display text-lg leading-snug text-ink">{t}</h3>
            </div>
            <p className="mt-2.5 pl-8 text-xs leading-relaxed text-ink-secondary text-pretty">
              {d}
            </p>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}

/* ------------------------------------------------------------------- cta -- */

export function CtaSection() {
  return (
    <section className="relative overflow-hidden">
      <div className="field-grid absolute inset-0 opacity-40" aria-hidden />
      <div className="relative mx-auto max-w-[100rem] px-5 py-28 text-center lg:px-10">
        <Reveal>
          <span
            aria-hidden
            className="ticks mx-auto mb-10 block h-12 w-full max-w-md opacity-60"
          />
          <Quote className="mx-auto size-4 text-accent" />
          <h2 className="mx-auto mt-6 max-w-[16ch] font-display text-[clamp(2.2rem,4.6vw,3.8rem)] leading-[1.02] tracking-[-0.024em] text-ink">
            See it on a <span className="italic text-accent">real case.</span>
          </h2>
          <p className="mx-auto mt-5 max-w-lg text-sm leading-relaxed text-ink-secondary">
            One fully populated investigation: eight documents, twenty-three
            entities, fourteen findings, three contradictions, one failed scan and
            a thirty-six-event ledger. All fictional.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Button asChild size="lg" variant="primary">
              <Link href="/login">
                Sign in to the demo
                <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="secondary">
              <Link href="/command-center">Go to Command Center</Link>
            </Button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
