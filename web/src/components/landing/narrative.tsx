"use client";

import * as React from "react";
import { motion, useMotionValue, useTransform, type MotionValue } from "framer-motion";
import {
  AlertTriangle,
  FileText,
  Gavel,
  Lock,
  Network,
  ScanSearch,
  ShieldQuestion,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { EASE, SPATIAL } from "@/lib/motion";
import { ScrollScene, MaskReveal } from "@/components/motion/scroll";
import { SpatialStage } from "@/components/spatial/spatial-panel";
import { field } from "@/components/field/field-store";
import { usePrefersReducedMotion } from "@/hooks";

/**
 * The landing narrative: seven beats that walk an evidence file from a pile of
 * documents to a sealed decision.
 *
 * This replaces five identical card grids. The argument for the product is the
 * pipeline itself, so the page performs the pipeline rather than describing it.
 *
 * Every figure shown here comes from the seeded demo case - the odometer
 * readings, the risk composite, the contradiction count are all values the real
 * pipeline produced, and the page says so. Nothing is invented for effect, and
 * there are no performance claims, because none have been measured at a scale
 * that would justify one.
 */

/**
 * `Beat` always injects `progress`, but the child's own type cannot express
 * that. A stable zero MotionValue stands in so the hooks below are called
 * unconditionally rather than guarded - a conditional hook here would break the
 * moment a beat was rendered outside a scene.
 */
function useProgress(progress?: MotionValue<number>) {
  const fallback = useMotionValue(0);
  return progress ?? fallback;
}

/**
 * Idle drift: the object hovers in place, independent of scroll.
 *
 * Each index gets its own period and phase so neighbours never bob in unison -
 * lockstep motion reads as one sheet moving rather than objects floating. This
 * is a separate wrapper, not motion props on the object itself, because an
 * inline transform would override positioning utilities like -translate-x-1/2.
 */
function Float({
  children,
  index = 0,
  amplitude = 12,
  className,
}: {
  children: React.ReactNode;
  index?: number;
  amplitude?: number;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  if (reduced) return <div className={className}>{children}</div>;
  const a = amplitude;
  const tilt = index % 2 ? 1.2 : -1.2;
  const sway = index % 2 ? 0.45 : -0.45;
  return (
    <motion.div
      className={className}
      // A loop through four offsets rather than a plain bob: up, across, down,
      // back. It traces a slow ellipse, which reads as hovering rather than as
      // a spring bouncing.
      animate={{
        y: [0, -a, 0, a * 0.6, 0],
        x: [0, a * sway, 0, -a * sway, 0],
        rotate: [0, tilt, 0, -tilt, 0],
      }}
      transition={{
        duration: 6 + (index % 3) * 1.1,
        delay: index * 0.35,
        repeat: Infinity,
        ease: "easeInOut",
      }}
    >
      {children}
    </motion.div>
  );
}

/* --------------------------------------------------------------- shell --- */

function BeatCopy({
  index,
  eyebrow,
  title,
  body,
  icon: Icon,
}: {
  index: number;
  eyebrow: string;
  title: string;
  body: string;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="relative z-10 max-w-md">
      <MaskReveal>
        <p className="label-micro mb-3 flex items-center gap-2">
          <span className="flex size-5 items-center justify-center rounded-xs border border-line bg-surface-2 font-mono text-[9px] text-ink-tertiary">
            {index}
          </span>
          <Icon className="size-3.5 text-accent" />
          {eyebrow}
        </p>
      </MaskReveal>
      <MaskReveal delay={0.08}>
        <h2 className="font-display text-2xl leading-[1.12] tracking-[-0.018em] text-ink sm:text-3xl">
          {title}
        </h2>
      </MaskReveal>
      <MaskReveal delay={0.16}>
        <p className="mt-4 text-sm leading-relaxed text-ink-secondary text-pretty">
          {body}
        </p>
      </MaskReveal>
    </div>
  );
}

function Beat({
  children,
  copy,
  signal,
}: {
  children: React.ReactNode;
  copy: React.ReactNode;
  /** Announced to the field as the beat is entered. */
  signal?: () => void;
}) {
  const fired = React.useRef(false);
  return (
    <ScrollScene
      // One screen per beat. The scenes float on their own now rather than
      // being driven by scroll, so a longer pin would just be dead scrolling.
      height="100vh"
      contentClassName="px-5 lg:px-10"
      onProgress={(step) => {
        if (step > 0.2 && step < 0.8 && !fired.current) {
          fired.current = true;
          signal?.();
        }
        if (step <= 0.1) fired.current = false;
      }}
    >
      {({ progress }) => (
        <div className="mx-auto grid w-full max-w-[92rem] items-center gap-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
          {copy}
          <SpatialStage className="relative h-[22rem] w-full overflow-hidden sm:h-[26rem]">
            {React.isValidElement(children)
              ? React.cloneElement(
                  children as React.ReactElement<{ progress?: MotionValue<number> }>,
                  { progress },
                )
              : children}
          </SpatialStage>
        </div>
      )}
    </ScrollScene>
  );
}

/** A document surface. The recurring object of the whole narrative. */
function DocSurface({
  label,
  meta,
  className,
  tone = "neutral",
  style,
}: {
  label: string;
  meta?: string;
  className?: string;
  tone?: "neutral" | "accent" | "warm";
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={style}
      className={cn(
        "absolute w-40 rounded-md border bg-surface-2/90 p-2.5 shadow-lift-2 backdrop-blur-[6px] sm:w-48",
        tone === "neutral" && "border-line",
        tone === "accent" && "border-accent/45 shadow-glow",
        tone === "warm" && "border-signal-warm/45 shadow-glow-warm",
        className,
      )}
    >
      <div className="flex items-center gap-1.5">
        <FileText
          className={cn(
            "size-3 shrink-0",
            tone === "warm" ? "text-signal-warm" : tone === "accent" ? "text-accent" : "text-ink-tertiary",
          )}
        />
        <span className="truncate font-mono text-[10px] text-ink-secondary">{label}</span>
      </div>
      {meta && (
        <p className="mt-1.5 font-mono text-[10px] tabular text-ink">{meta}</p>
      )}
      {/* implied text lines - never lorem, just rules */}
      <div className="mt-2 space-y-1" aria-hidden>
        <span className="block h-px w-full bg-line" />
        <span className="block h-px w-4/5 bg-line" />
        <span className="block h-px w-2/3 bg-line" />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- beat 1 ---- */

/** A loose pile - unrelated files, no shared structure - laid out so every card
 *  sits fully inside the stage without overlapping its neighbours. */
const SCATTER = [
  { x: 5, y: 10, r: -6, name: "FNOL-88431-claim-form.pdf" },
  { x: 37, y: 8, r: 4, name: "PR-2024-11-08-4471.pdf" },
  { x: 60, y: 22, r: -3, name: "assessor-report-vh-8821.pdf" },
  { x: 8, y: 56, r: 5, name: "kestrel-INV-20412.pdf" },
  { x: 35, y: 44, r: -2, name: "thread-r-whitfield.eml" },
  { x: 59, y: 62, r: 7, name: "towing-receipt-2231.jpg" },
];

function BeatFragments() {
  return (
    <div className="relative h-full w-full">
      {SCATTER.map((d, i) => (
        <div
          key={d.name}
          className="absolute"
          style={{ left: `${d.x}%`, top: `${d.y}%`, rotate: `${d.r}deg` }}
        >
          <Float index={i}>
            <DocSurface label={d.name} className="!relative" />
          </Float>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- beat 2 ---- */

const ENTITIES = [
  { id: "veh", label: "LX19 KTR", x: 50, y: 12, kind: "vehicle" },
  { id: "per", label: "Rachel Whitfield", x: 14, y: 44, kind: "person" },
  { id: "pol", label: "MV-771254", x: 84, y: 42, kind: "policy" },
  { id: "loc", label: "Cricklade", x: 30, y: 82, kind: "location" },
  { id: "amt", label: "GBP 18,400.00", x: 72, y: 80, kind: "amount" },
];

const ENTITY_LINKS: [string, string][] = [
  ["veh", "per"], ["veh", "pol"], ["per", "loc"], ["pol", "amt"], ["veh", "amt"],
];

function BeatEntities() {
  const reduced = usePrefersReducedMotion();

  return (
    <div className="relative h-full w-full">
      <svg className="absolute inset-0 h-full w-full" aria-hidden>
        {ENTITY_LINKS.map(([a, b], i) => {
          const from = ENTITIES.find((e) => e.id === a)!;
          const to = ENTITIES.find((e) => e.id === b)!;
          return (
            <motion.line
              key={`${a}-${b}`}
              x1={`${from.x}%`} y1={`${from.y}%`}
              x2={`${to.x}%`} y2={`${to.y}%`}
              stroke="hsl(var(--accent))"
              strokeWidth={1}
              strokeOpacity={0.35}
              initial={reduced ? false : { pathLength: 0, opacity: 0 }}
              whileInView={{ pathLength: 1, opacity: 1 }}
              viewport={{ once: true }}
              transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.3 + i * 0.08 }}
            />
          );
        })}
      </svg>
      {ENTITIES.map((e, i) => (
        // Three layers so no transform fights another: the outer span owns
        // the centring translate, Float owns the drift, the inner owns the
        // reveal. On one element, the reveal's inline transform replaced the
        // centring and the tags hung off their line ends by the top-left corner.
        <span
          key={e.id}
          className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${e.x}%`, top: `${e.y}%` }}
        >
          {/* Held under the tag's half-height, so the line end stays hidden
              beneath the tag instead of poking out as it drifts. */}
          <Float index={i} amplitude={7}>
            <motion.span
              className="block whitespace-nowrap rounded-xs border border-line bg-surface-3/90 px-2 py-1 font-mono text-[10px] text-ink shadow-lift-1 backdrop-blur-[6px]"
              initial={reduced ? false : { opacity: 0, scale: 0.9 }}
              whileInView={{ opacity: 1, scale: 1 }}
              viewport={{ once: true }}
              transition={{ duration: SPATIAL.approach, ease: EASE.out, delay: 0.1 + i * 0.07 }}
            >
              <span className="mr-1.5 text-ink-tertiary">{e.kind}</span>
              {e.label}
            </motion.span>
          </Float>
        </span>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- beat 3 ---- */

const CANDIDATES = [
  { label: "policy · 7.1 Notification of loss", score: 0.51, hit: true },
  { label: "policy · 3.4 Total loss valuation", score: 0.38, hit: true },
  { label: "claim form · declaration", score: 0.29, hit: true },
  { label: "invoice · line items", score: 0.18, hit: false },
  { label: "email · thread reply", score: 0.11, hit: false },
];

function BeatRetrieval() {
  const reduced = usePrefersReducedMotion();
  return (
    <div className="relative h-full w-full">
      <motion.div
        className="absolute left-1/2 top-3 w-[min(22rem,92%)] -translate-x-1/2 rounded-full border border-accent/40 bg-surface-2/90 px-4 py-2 shadow-glow backdrop-blur-[8px]"
        initial={reduced ? false : { opacity: 0, y: -10 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: SPATIAL.approach, ease: EASE.out }}
      >
        <span className="flex items-center gap-2">
          <ScanSearch className="size-3.5 shrink-0 text-accent" />
          <span className="truncate text-xs text-ink">
            How long does a claimant have to notify a loss?
          </span>
        </span>
      </motion.div>

      <div className="absolute inset-x-0 top-20 space-y-1.5 px-2">
        {CANDIDATES.map((c, i) => (
          <motion.div
            key={c.label}
            className={cn(
              "flex items-center gap-3 rounded-sm border px-3 py-2 backdrop-blur-[6px]",
              c.hit
                ? "border-accent/35 bg-accent/[0.06]"
                : "border-line-subtle bg-surface-2/70 opacity-45",
            )}
            initial={reduced ? false : { opacity: 0, x: -14 }}
            whileInView={{ opacity: c.hit ? 1 : 0.45, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: SPATIAL.approach, ease: EASE.out, delay: 0.25 + i * 0.08 }}
          >
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-secondary">
              {c.label}
            </span>
            <span className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-surface-4">
              <span
                className={cn("block h-full rounded-full", c.hit ? "bg-accent" : "bg-ink-tertiary")}
                style={{ width: `${c.score * 100}%` }}
              />
            </span>
            <span className="w-10 shrink-0 text-right font-mono text-[11px] tabular text-ink-tertiary">
              {c.score.toFixed(2)}
            </span>
          </motion.div>
        ))}
      </div>

      <p className="absolute inset-x-2 bottom-1 font-mono text-[10px] text-ink-tertiary">
        threshold 0.25 · everything below it is dropped, not ranked lower
      </p>
    </div>
  );
}

/* ------------------------------------------------------------- beat 4 ---- */

function BeatContradiction({ progress }: { progress?: MotionValue<number> }) {
  const reduced = usePrefersReducedMotion();
  const glow = useTransform(useProgress(progress), [0.3, 0.6], [0, 1]);

  return (
    <div className="relative h-full w-full">
      <DocSurface
        label="FNOL-88431-claim-form.pdf"
        meta="41,200 miles"
        tone="warm"
        style={{ left: "2%", top: "16%" }}
      />
      <DocSurface
        label="assessor-report-vh-8821.pdf"
        meta="63,880 miles"
        tone="warm"
        style={{ right: "2%", bottom: "16%", left: "auto" }}
      />

      <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        <motion.line
          x1="26%" y1="34%" x2="74%" y2="66%"
          stroke="hsl(var(--signal-warm))"
          strokeWidth={1.25}
          strokeDasharray="4 4"
          style={reduced ? { strokeOpacity: 0.6 } : { strokeOpacity: glow }}
        />
      </svg>

      <motion.div
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-signal-warm/50 bg-surface-2/95 px-3 py-2 text-center shadow-glow-warm backdrop-blur-[8px]"
        initial={reduced ? false : { opacity: 0, scale: 0.94 }}
        whileInView={{ opacity: 1, scale: 1 }}
        viewport={{ once: true }}
        transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.35 }}
      >
        <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
          <AlertTriangle className="size-3.5 text-signal-warm" />
          Odometer reading disagrees
        </p>
        <p className="mt-0.5 font-mono text-[10px] text-ink-tertiary">
          severity HIGH · 22,680 mile gap
        </p>
      </motion.div>
    </div>
  );
}

/* ------------------------------------------------------------- beat 5 ---- */

const RISK = [
  { label: "Evidence integrity", value: 57 },
  { label: "Behavioural", value: 65 },
  { label: "Financial exposure", value: 41 },
  { label: "Policy alignment", value: 41 },
];

function BeatRisk() {
  const reduced = usePrefersReducedMotion();
  return (
    <div className="relative h-full w-full rounded-md border border-line bg-surface-2/80 p-5 shadow-lift-2 backdrop-blur-[8px]">
      <div className="flex items-baseline justify-between">
        <p className="label-micro">Composite risk</p>
        <p className="font-mono text-3xl font-medium tabular leading-none text-ink">52</p>
      </div>
      <p className="mt-1 text-right font-mono text-[10px] uppercase tracking-[0.1em] text-status-guarded">
        guarded
      </p>

      <div className="mt-5 space-y-3">
        {RISK.map((r, i) => (
          <div key={r.label}>
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-ink-secondary">{r.label}</span>
              <span className="font-mono text-[11px] tabular text-ink-tertiary">{r.value}</span>
            </div>
            <span className="mt-1 block h-1 w-full overflow-hidden rounded-full bg-surface-4">
              <motion.span
                className="block h-full rounded-full bg-accent/80"
                initial={reduced ? { width: `${r.value}%` } : { width: 0 }}
                whileInView={{ width: `${r.value}%` }}
                viewport={{ once: true }}
                transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.15 + i * 0.09 }}
              />
            </span>
          </div>
        ))}
      </div>

      <div className="mt-5 flex items-start gap-2 rounded-sm border border-status-elevated/30 bg-status-elevated/[0.06] px-2.5 py-2">
        <ShieldQuestion className="mt-px size-3.5 shrink-0 text-status-elevated" />
        <p className="text-[11px] leading-relaxed text-ink-secondary">
          Proof of ownership (V5C) is outstanding - no document classified as
          registration has been indexed for this case.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- beat 6 ---- */

function BeatReview() {
  const reduced = usePrefersReducedMotion();
  const reveal = (delay: number) => ({
    initial: reduced ? false : { opacity: 0 },
    whileInView: { opacity: 1 },
    viewport: { once: true },
    transition: { duration: SPATIAL.approach, ease: EASE.out, delay },
  });

  return (
    <div className="relative h-full w-full">
      {/* Inset from the frame edges so the float's sway never clips a card. */}
      <motion.div className="absolute left-[3%] top-[14%] w-[44%]" {...reveal(0.1)}>
        <Float
          index={0}
          className="rounded-md border border-line bg-surface-2/85 p-3 shadow-lift-2 backdrop-blur-[6px]"
        >
          <p className="label-micro mb-1.5">AI recommendation</p>
          <p className="text-xs font-medium text-ink">Request evidence</p>
          <ul className="mt-2 space-y-1">
            {[
              ["+0.45", "Unresolved contradiction"],
              ["+0.30", "Evidence outstanding"],
              ["+0.15", "Document unreadable"],
            ].map(([w, l]) => (
              <li key={l} className="flex items-center gap-2 font-mono text-[10px]">
                <span className="text-status-critical">{w}</span>
                <span className="truncate text-ink-tertiary">{l}</span>
              </li>
            ))}
          </ul>
        </Float>
      </motion.div>

      <motion.div className="absolute right-[3%] bottom-[14%] w-[44%]" {...reveal(0.25)}>
        <Float
          index={1}
          className="rounded-md border border-accent/40 bg-surface-2/85 p-3 shadow-glow backdrop-blur-[6px]"
        >
          <p className="label-micro mb-1.5">Human decision</p>
          <p className="text-xs font-medium text-ink">Refer for investigation</p>
          <p className="mt-2 rounded-xs border border-status-critical/40 bg-status-critical/10 px-1.5 py-0.5 text-center font-mono text-[10px] uppercase text-status-critical">
            overturned
          </p>
          <p className="mt-2 text-[10px] leading-relaxed text-ink-tertiary">
            Agreement is derived on the server, so an override cannot be filed as
            an agreement.
          </p>
        </Float>
      </motion.div>
    </div>
  );
}

/* ------------------------------------------------------------- beat 7 ---- */

const LEDGER = [
  ["#31", "AI.ANSWER_RETURNED", "eci-extractive-v1"],
  ["#33", "REVIEW.APPROVE", "M. Delaney"],
  ["#34", "CASE.ESCALATED", "Escalation rules"],
  ["#35", "REVIEW.MODIFY", "M. Delaney"],
  ["#36", "CASE.DECIDED", "M. Delaney"],
];

function BeatAudit() {
  const reduced = usePrefersReducedMotion();
  return (
    <div className="relative h-full w-full rounded-md border border-line bg-surface-2/80 p-4 shadow-lift-2 backdrop-blur-[8px]">
      <p className="label-micro mb-3 flex items-center gap-2">
        <Lock className="size-3 text-accent" />
        Append-only ledger
      </p>
      <ul className="space-y-1">
        {LEDGER.map(([seq, action, actor], i) => (
          <motion.li
            key={seq}
            className="flex items-center gap-3 rounded-sm border border-line-subtle bg-surface-3/60 px-2.5 py-2"
            initial={reduced ? false : { opacity: 0, y: 10 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: SPATIAL.approach, ease: EASE.out, delay: i * 0.09 }}
          >
            <span className="font-mono text-[10px] text-ink-tertiary">{seq}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink">{action}</span>
            <span className="truncate font-mono text-[10px] text-ink-tertiary">{actor}</span>
          </motion.li>
        ))}
      </ul>
      <p className="mt-3 font-mono text-[10px] leading-relaxed text-ink-tertiary">
        UPDATE and DELETE are revoked at the database role level. Entries are
        appended, never edited.
      </p>
    </div>
  );
}

/* --------------------------------------------------------------- export -- */

export function Narrative() {
  return (
    <div id="narrative">
      <Beat
        signal={() => field.signal({ kind: "processing", progress: 0.4 })}
        copy={
          <BeatCopy
            index={1}
            icon={FileText}
            eyebrow="Ingest"
            title="A case arrives as a pile of unrelated files."
            body="Claim forms, scanned police reports, repair invoices, an email thread, a photograph of a receipt. Different formats, different quality, no shared structure. Type is decided from the file header - never the extension."
          />
        }
      >
        <BeatFragments />
      </Beat>

      <Beat
        signal={() => field.signal({ kind: "focus" })}
        copy={
          <BeatCopy
            index={2}
            icon={Network}
            eyebrow="Extract"
            title="Facts surface, and start referring to each other."
            body="Twelve entity types are extracted with per-hit confidence - capped by the OCR confidence of the region they were read from, so a confident extractor cannot launder a bad scan into a trusted fact."
          />
        }
      >
        <BeatEntities />
      </Beat>

      <Beat
        signal={() => field.signal({ kind: "query" })}
        copy={
          <BeatCopy
            index={3}
            icon={ScanSearch}
            eyebrow="Retrieve"
            title="A question pulls the relevant evidence forward."
            body="Dense and lexical search run together. Fusion decides the order; an absolute score decides what is relevant enough to use at all. Below the threshold, evidence is dropped rather than quietly ranked lower."
          />
        }
      >
        <BeatRetrieval />
      </Beat>

      <Beat
        signal={() => field.signal({ kind: "conflict", severity: "HIGH" })}
        copy={
          <BeatCopy
            index={4}
            icon={AlertTriangle}
            eyebrow="Cross-check"
            title="Two documents disagree about the same fact."
            body="Not two documents mentioning different numbers - the same field, in conflict. That distinction is what separates a real finding from noise, and it is why this case reports two contradictions rather than nine."
          />
        }
      >
        <BeatContradiction />
      </Beat>

      <Beat
        copy={
          <BeatCopy
            index={5}
            icon={ShieldQuestion}
            eyebrow="Assess"
            title="Risk is composed, not asserted."
            body="Four measured components with configurable weights and a visible decomposition. Every number traces to a signal on the case, and missing evidence is named rather than folded into a score."
          />
        }
      >
        <BeatRisk />
      </Beat>

      <Beat
        copy={
          <BeatCopy
            index={6}
            icon={Gavel}
            eyebrow="Decide"
            title="A person decides. The system records whether they agreed."
            body="The recommendation carries signed, evidence-linked drivers instead of an opaque score. Agreement is derived server-side by comparing the final action against the recommended one - which is what makes an override rate worth measuring."
          />
        }
      >
        <BeatReview />
      </Beat>

      <Beat
        signal={() => field.signal({ kind: "settled" })}
        copy={
          <BeatCopy
            index={7}
            icon={Lock}
            eyebrow="Prove"
            title="The decision and everything behind it are sealed."
            body="An append-only ledger holds every upload, extraction, answer, escalation and decision, with the actor recorded on each. It is the difference between a system you can use and one you can defend."
          />
        }
      >
        <BeatAudit />
      </Beat>
    </div>
  );
}
