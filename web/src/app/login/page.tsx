"use client";

import * as React from "react";
import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Lock } from "lucide-react";
import { API_BASE, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { EASE, SPATIAL } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/hooks";
import { Field, Input } from "@/components/primitives/controls";
import { Mark } from "@/components/layout/mark";
import { ErrorState } from "@/components/feedback/states";
import { BRAND } from "@/lib/brand";

const DEMO_ACCOUNTS = [
  ["priya@northgate-assurance.test", "Analyst", "owns cases, uploads, asks the copilot"],
  ["marcus@northgate-assurance.test", "Reviewer", "works the queue, decides, sees the audit log"],
  ["admin@northgate-assurance.test", "Admin", "everything, including delete"],
  ["viewer@northgate-assurance.test", "Read-only", "reads; every mutation is refused"],
];
const DEMO_PASSWORD = "Investigate2024";

const INPUT_CLASS = cn(
  "h-10 border-line bg-surface-1/70 px-3 font-mono text-[13px] tracking-[0.02em]",
  "hover:border-line-strong focus:border-accent focus:bg-surface-1",
  "focus:outline-none focus:ring-0",
);

/* ------------------------------------------------------------- split-flap -- */

/**
 * One leaf of a split-flap board.
 *
 * Each leaf shuffles through a few characters before settling on its own, which
 * is what sells the mechanism: a board where every letter lands at once is a
 * fade with extra steps. The shuffle is seeded per index rather than random, so
 * the server and the client render the same first frame.
 */
const SHUFFLE = "ACEHLMNORSTU";

function Flap({ char, index, reduced }: { char: string; index: number; reduced: boolean }) {
  const [shown, setShown] = React.useState(reduced ? char : SHUFFLE[index % SHUFFLE.length]);

  React.useEffect(() => {
    if (reduced) {
      setShown(char);
      return;
    }
    let step = 0;
    const steps = 3 + index;
    const id = window.setInterval(() => {
      step += 1;
      setShown(step >= steps ? char : SHUFFLE[(index + step * 5) % SHUFFLE.length]);
      if (step >= steps) window.clearInterval(id);
    }, 85);
    return () => window.clearInterval(id);
  }, [char, index, reduced]);

  return (
    <span className="relative block h-[1.15em] w-[0.78em] overflow-hidden border-b border-line-subtle/70 bg-surface-1/50">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={shown}
          initial={reduced ? false : { rotateX: -82, opacity: 0.4 }}
          animate={{ rotateX: 0, opacity: 1 }}
          exit={reduced ? undefined : { rotateX: 70, opacity: 0 }}
          transition={{ duration: 0.16, ease: EASE.out }}
          style={{ transformOrigin: "50% 0%" }}
          className="absolute inset-0 flex items-center justify-center font-display leading-none text-ink"
        >
          {shown}
        </motion.span>
      </AnimatePresence>
      {/* the hinge line across the middle of every leaf */}
      <span
        aria-hidden
        className="absolute inset-x-0 top-1/2 h-px bg-sunken/90"
      />
    </span>
  );
}

function SplitFlapTitle({ reduced }: { reduced: boolean }) {
  return (
    <div
      className="flex gap-1 text-[2.6rem] tracking-[0.1em] sm:text-[3.2rem]"
      role="img"
      aria-label={BRAND.name}
    >
      {BRAND.name.split("").map((c, i) => (
        <Flap key={i} char={c} index={i} reduced={reduced} />
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------- room -- */

/** Deterministic dust: fixed positions, so the server and client agree. */
const DUST = [
  { left: "18%", top: "72%", size: 2, dur: 15, delay: 0, x: "22px" },
  { left: "31%", top: "88%", size: 1.5, dur: 19, delay: 3, x: "-16px" },
  { left: "44%", top: "64%", size: 2.5, dur: 17, delay: 6, x: "12px" },
  { left: "57%", top: "92%", size: 1.5, dur: 21, delay: 1.5, x: "-24px" },
  { left: "69%", top: "70%", size: 2, dur: 16, delay: 8, x: "18px" },
  { left: "78%", top: "85%", size: 1.5, dur: 23, delay: 4.5, x: "-10px" },
];

function Room({ reduced }: { reduced: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* ruled paper, the same surface the product sits on */}
      <div
        className="absolute inset-0 opacity-50"
        style={{
          backgroundImage:
            "repeating-linear-gradient(to bottom, hsl(var(--line-subtle) / 0.4) 0 1px, transparent 1px 38px)",
        }}
      />
      {/* the shaft from the high window */}
      <div
        className="absolute -inset-y-[25%] left-[2%] w-[62%]"
        style={{
          transform: "skewX(-15deg)",
          background:
            "linear-gradient(100deg, transparent, hsl(var(--field-bloom) / 0.13) 44%, hsl(var(--field-bloom) / 0.04) 66%, transparent 80%)",
          filter: "blur(26px)",
        }}
      />
      {!reduced &&
        DUST.map((d, i) => (
          <span
            key={i}
            className="absolute rounded-full bg-accent/60"
            style={{
              left: d.left,
              top: d.top,
              width: d.size,
              height: d.size,
              ["--drift-x" as string]: d.x,
              animation: `drift ${d.dur}s linear ${d.delay}s infinite`,
            }}
          />
        ))}
      {/* dark corners */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(115% 100% at 38% 40%, transparent 30%, hsl(var(--field) / 0.8) 72%, hsl(var(--bg-sunken)) 100%)",
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------- page -- */

/**
 * Sign-in as the moment a sealed file is opened.
 *
 * A split-flap board announces the system, a dossier plate settles onto the
 * table under a shaft of light, and a wax seal sits across the form. Breaking
 * the seal runs a scanner pass over the plate and hands over the form.
 *
 * The seal is theatre, never a lock. It is a real button, and focusing any
 * field from the keyboard breaks it automatically - so the form is operable
 * start to finish without ever knowing the seal was there. That is the rule
 * every cinematic surface in this product follows: the drama is in the chrome,
 * never in the path to getting work done.
 */
function LoginForm() {
  const { login, register, user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || "/command-center";
  const reduced = usePrefersReducedMotion();

  const [mode, setMode] = React.useState<"login" | "register">("login");
  const [sealed, setSealed] = React.useState(true);
  /** True for the length of the break itself, which drives the flash, the
   *  plate's recoil and the shards. Separate from `sealed` because the seal is
   *  gone instantly while the impact takes most of a second to settle. */
  const [breaking, setBreaking] = React.useState(false);
  const [email, setEmail] = React.useState("priya@northgate-assurance.test");
  const [password, setPassword] = React.useState(DEMO_PASSWORD);
  const [name, setName] = React.useState("");
  const [org, setOrg] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    if (user) router.replace(next);
  }, [user, router, next]);

  const unseal = React.useCallback(() => {
    setSealed((wasSealed) => {
      if (wasSealed && !reduced) {
        setBreaking(true);
        window.setTimeout(() => setBreaking(false), 900);
      }
      return false;
    });
  }, [reduced]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      if (mode === "login") {
        await login(email, password);
      } else {
        await register({
          email,
          password,
          displayName: name,
          organisation: org || undefined,
        });
      }
      router.replace(next);
    } catch (err) {
      // Never guess at the cause: an ApiError carries the server's own message,
      // and anything else is reported verbatim so the real fault is visible
      // rather than masked by a plausible-sounding assumption.
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof TypeError) {
        setError(
          `Could not reach the API at ${API_BASE}. Is the backend running? (${err.message})`,
        );
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="relative min-h-dvh overflow-hidden bg-base">
      <Room reduced={reduced} />

      <main className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col justify-center px-5 py-14">
        {/* the board */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: SPATIAL.approach, ease: EASE.out }}
          className="mb-7 flex items-end justify-between gap-4"
        >
          <SplitFlapTitle reduced={reduced} />
          <Mark className="mb-1 size-7 opacity-70" />
        </motion.div>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: SPATIAL.settle, ease: EASE.out, delay: 0.45 }}
          className="mb-5 font-mono text-[9px] uppercase tracking-[0.3em] text-ink-tertiary"
        >
          {BRAND.descriptor}
        </motion.p>

        {/* the dossier plate */}
        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 22, rotateX: 7 }}
          animate={
            breaking
              ? // The recoil. Sub-pixel travel on a short, uneven curve: a
                // plate struck once, not a thing wobbling.
                { opacity: 1, y: 0, rotateX: 0, x: [0, -4, 3.5, -2, 1, 0] }
              : { opacity: 1, y: 0, rotateX: 0, x: 0 }
          }
          transition={
            breaking
              ? { duration: 0.42, ease: EASE.out }
              : { duration: SPATIAL.settle, ease: EASE.out, delay: 0.3 }
          }
          className="relative border border-line bg-surface-1/80 shadow-lift-3 backdrop-blur-md"
        >
          <span aria-hidden className="ticks absolute inset-2.5" />

          {/* The flash. Covers the whole plate for a third of a second, so the
              break registers as an event in the room rather than as an element
              being removed from a form. */}
          <AnimatePresence>
            {breaking && (
              <motion.span
                aria-hidden
                initial={{ opacity: 0 }}
                animate={{ opacity: [0, 0.5, 0.12, 0] }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.45, ease: EASE.out, times: [0, 0.12, 0.4, 1] }}
                className="pointer-events-none absolute inset-0 z-30"
                style={{
                  background:
                    "radial-gradient(60% 55% at 50% 52%, hsl(var(--accent) / 0.8), hsl(var(--accent) / 0.25) 55%, transparent 78%)",
                }}
              />
            )}
          </AnimatePresence>

          {/* file tab along the top edge */}
          <div className="flex items-center justify-between border-b border-line-subtle px-5 py-2.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.24em] text-ink-tertiary">
              {mode === "login" ? "Access request" : "New credential"}
            </span>
            <span className="font-mono text-[9px] uppercase tracking-[0.24em] text-accent/80">
              File 001
            </span>
          </div>

          <div className="relative p-5 sm:p-6">
            {/* The scanner pass: one sweep across the plate the moment the
                seal breaks, then it is gone. */}
            <AnimatePresence>
              {!sealed && !reduced && (
                <motion.span
                  aria-hidden
                  initial={{ x: "-130%", opacity: 0 }}
                  animate={{ x: "230%", opacity: [0, 1, 1, 0] }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 1.1, ease: EASE.inOut }}
                  className="pointer-events-none absolute inset-y-0 left-0 z-20 w-1/3 -skew-x-12"
                  style={{
                    background:
                      "linear-gradient(90deg, transparent, hsl(var(--accent) / 0.16), transparent)",
                  }}
                />
              )}
            </AnimatePresence>

            <motion.div
              animate={{
                opacity: sealed ? 0.25 : 1,
                filter: sealed && !reduced ? "blur(2.5px)" : "blur(0px)",
              }}
              transition={{ duration: reduced ? 0.15 : 0.7, ease: EASE.out }}
              className={cn(sealed && "pointer-events-none select-none")}
              aria-hidden={sealed}
            >
              <form onSubmit={submit} className="space-y-3.5" onFocusCapture={unseal}>
                <Field label="Email" htmlFor="email" required>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    required
                    tabIndex={sealed ? -1 : undefined}
                    data-cursor-native="true"
                    className={INPUT_CLASS}
                  />
                </Field>

                {mode === "register" && (
                  <>
                    <Field label="Display name" htmlFor="name" required>
                      <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        tabIndex={sealed ? -1 : undefined}
                        data-cursor-native="true"
                        className={INPUT_CLASS}
                      />
                    </Field>
                    <Field
                      label="Organisation"
                      htmlFor="org"
                      hint="Leave blank to derive it from your email domain."
                    >
                      <Input
                        value={org}
                        onChange={(e) => setOrg(e.target.value)}
                        tabIndex={sealed ? -1 : undefined}
                        data-cursor-native="true"
                        className={INPUT_CLASS}
                      />
                    </Field>
                  </>
                )}

                <Field
                  label="Password"
                  htmlFor="password"
                  required
                  hint={
                    mode === "register"
                      ? "At least 10 characters, with letters and digits."
                      : undefined
                  }
                >
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    required
                    tabIndex={sealed ? -1 : undefined}
                    data-cursor-native="true"
                    className={INPUT_CLASS}
                  />
                </Field>

                {error && (
                  <ErrorState
                    compact
                    title={mode === "login" ? "Sign-in failed" : "Registration failed"}
                    description={error}
                    traceId="auth"
                  />
                )}

                <button
                  type="submit"
                  disabled={pending}
                  tabIndex={sealed ? -1 : undefined}
                  className={cn(
                    "group relative flex h-11 w-full items-center justify-center gap-2 overflow-hidden",
                    "bg-accent font-mono text-[11px] uppercase tracking-[0.22em] text-accent-contrast",
                    "transition-colors duration-fast hover:bg-accent-hover",
                    "focus-visible:outline-none disabled:opacity-60",
                  )}
                >
                  {pending ? "Opening…" : mode === "login" ? "Open the file" : "Create credential"}
                  {!pending && (
                    <ArrowRight className="size-3.5 transition-transform duration-base group-hover:translate-x-1" />
                  )}
                </button>
              </form>

              <button
                type="button"
                tabIndex={sealed ? -1 : undefined}
                onClick={() => {
                  setMode(mode === "login" ? "register" : "login");
                  setError(null);
                }}
                className="mt-4 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-tertiary transition-colors hover:text-accent"
              >
                {mode === "login" ? "No credential? Create one" : "Have a credential? Sign in"}
              </button>

              {/* demo accounts: one click fills the form */}
              <div className="mt-6 border-t border-line-subtle pt-4">
                <p className="label-micro mb-2.5 flex items-center gap-1.5">
                  <Lock className="size-3" />
                  Demonstration credentials
                </p>
                <ul className="grid grid-cols-2 gap-1.5">
                  {DEMO_ACCOUNTS.map(([account, role, description]) => {
                    const active = email === account && mode === "login";
                    return (
                      <li key={account}>
                        <button
                          type="button"
                          tabIndex={sealed ? -1 : undefined}
                          title={`${account} - ${description}`}
                          onClick={() => {
                            setMode("login");
                            setEmail(account);
                            setPassword(DEMO_PASSWORD);
                            setError(null);
                          }}
                          className={cn(
                            "flex w-full items-center gap-2 border px-2.5 py-2 text-left transition-colors duration-fast",
                            active
                              ? "border-accent/50 bg-accent/10 text-accent"
                              : "border-line-subtle bg-surface-2/60 text-ink-secondary hover:border-line hover:text-ink",
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "size-1 shrink-0",
                              active ? "bg-accent" : "bg-ink-disabled",
                            )}
                          />
                          <span className="font-mono text-[10px] uppercase tracking-[0.12em]">
                            {role}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2.5 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-tertiary">
                  Passphrase · {DEMO_PASSWORD}
                </p>
              </div>
            </motion.div>

            {/* The seal. Sits over the form until it is broken. */}
            <AnimatePresence>
              {sealed && (
                <motion.button
                  type="button"
                  onClick={unseal}
                  aria-label="Break the seal to open the sign-in form"
                  initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.3, rotate: -16 }}
                  animate={{ opacity: 1, scale: 1, rotate: -7 }}
                  exit={
                    reduced
                      ? { opacity: 0 }
                      : { opacity: 0, scale: 1.45, rotate: 6, filter: "blur(5px)" }
                  }
                  transition={{ duration: reduced ? 0.15 : 0.55, ease: EASE.out }}
                  className="absolute inset-0 z-10 flex items-center justify-center"
                >
                  <span className="flex size-40 flex-col items-center justify-center gap-1 rounded-full border-[3px] border-accent/70 text-accent shadow-[0_0_40px_-12px_hsl(var(--accent)/0.5)]">
                    <span className="h-px w-16 bg-accent/50" />
                    <span className="font-mono text-[11px] font-bold uppercase tracking-[0.18em]">
                      Sealed
                    </span>
                    <span className="font-display text-[1.35rem] italic leading-none">
                      Confidential
                    </span>
                    <span className="h-px w-16 bg-accent/50" />
                    <span className="mt-1 font-mono text-[8px] uppercase tracking-[0.22em] opacity-80">
                      Break to continue
                    </span>
                  </span>
                </motion.button>
              )}
            </AnimatePresence>

            {/* Shards. Eight fragments of wax thrown out along fixed angles -
                fixed, not random, so the break looks struck rather than
                simulated, and so two visitors see the same thing. */}
            <AnimatePresence>
              {breaking &&
                [0, 45, 90, 135, 180, 225, 270, 315].map((angle, i) => (
                  <motion.span
                    key={angle}
                    aria-hidden
                    className="pointer-events-none absolute left-1/2 top-1/2 z-20 h-px w-7 origin-left bg-accent"
                    initial={{ opacity: 0.9, rotate: angle, scaleX: 0.3, x: 0, y: 0 }}
                    animate={{
                      opacity: 0,
                      rotate: angle,
                      scaleX: 1,
                      x: Math.cos((angle * Math.PI) / 180) * 150,
                      y: Math.sin((angle * Math.PI) / 180) * 150,
                    }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.6, ease: EASE.out, delay: i * 0.012 }}
                  />
                ))}
            </AnimatePresence>
          </div>
        </motion.div>

        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: SPATIAL.settle, delay: 0.8 }}
          className="mt-6 text-center text-2xs leading-relaxed tracking-normal text-ink-tertiary"
        >
          All seeded data is fictional. Documents are processed through the real
          pipeline: extraction, OCR, chunking, embedding and entity recognition
          all actually run.{" "}
          <Link href="/" className="text-ink-secondary underline-offset-4 hover:text-accent hover:underline">
            Back to the overview
          </Link>
        </motion.p>
      </main>
    </div>
  );
}

/**
 * `useSearchParams` opts the subtree into client-side rendering, so the page
 * shell must supply a Suspense boundary or the whole route fails to prerender.
 */
export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-base">
          <span className="font-mono text-2xs uppercase tracking-[0.2em] text-ink-tertiary">
            Opening the archive…
          </span>
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
