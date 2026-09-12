"use client";

import * as React from "react";
import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, type Variants } from "framer-motion";
import { ArrowRight, Lock } from "lucide-react";
import { API_BASE, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/hooks";
import { Field, Input } from "@/components/primitives/controls";
import { Wordmark } from "@/components/layout/mark";
import { LampLight, PullLamp, useLampSway } from "@/components/auth/pull-lamp";
import { Storm } from "@/components/auth/storm";
import { ErrorState } from "@/components/feedback/states";

const DEMO_ACCOUNTS = [
  ["priya@northgate-assurance.test", "Analyst", "owns cases, uploads, asks the copilot"],
  ["marcus@northgate-assurance.test", "Reviewer", "works the queue, decides, sees the audit log"],
  ["admin@northgate-assurance.test", "Admin", "everything, including delete"],
  ["viewer@northgate-assurance.test", "Read-only", "reads; every mutation is refused"],
];
const DEMO_PASSWORD = "Investigate2024";

/** Moonlight: the one colour in the room. Everything lit reads it from here. */
const LIGHT_VARS = {
  "--lamp": "206 100% 87%",
  "--lamp-glow": "199 95% 74%",
} as React.CSSProperties;

/** How long after the switch the card starts to appear. With the storm it
 *  waits for the second strike to fade; a quiet switch-on needs no wait. */
const REVEAL_AFTER_STORM = 1.05;
const REVEAL_QUIET = 0.25;

const INPUT_CLASS = cn(
  "h-11 rounded-lg border-white/[0.08] bg-white/[0.03] px-3.5 text-[15px]",
  "hover:border-white/[0.14] focus:border-[hsl(var(--lamp)/0.55)] focus:bg-white/[0.05]",
  "focus:outline-none focus:ring-4 focus:ring-[hsl(var(--lamp)/0.12)]",
);

/**
 * Sign-in as a dark room with one lamp.
 *
 * The screen opens pure black: nothing is visible but a hanging dome lamp,
 * swaying, an ember glowing in its mouth. Switching it on - click the dome or
 * pull the chain - surges the bulb, a thunderstorm strikes twice across the
 * room behind it, and when the lightning fades the lamp holds a steady
 * moonlight beam and the sign-in card assembles in it, piece by piece.
 *
 * The dark is theatre, never a lock: the form stays in the tab order, and
 * focusing any field from the keyboard switches the light on by itself -
 * quietly, without the storm, since someone already typing wants the form,
 * not a show.
 */
function LoginForm() {
  const { login, register, user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || "/command-center";

  const [mode, setMode] = React.useState<"login" | "register">("login");
  const [lampLit, setLampLit] = React.useState(false);
  const [strike, setStrike] = React.useState(0);
  const [stormed, setStormed] = React.useState(false);
  const [email, setEmail] = React.useState("priya@northgate-assurance.test");
  const [password, setPassword] = React.useState(DEMO_PASSWORD);
  const [name, setName] = React.useState("");
  const [org, setOrg] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const reduced = usePrefersReducedMotion();
  const sway = useLampSway();

  React.useEffect(() => {
    if (user) router.replace(next);
  }, [user, router, next]);

  // The lamp itself is the only route to the storm.
  const toggleLamp = React.useCallback(
    (on: boolean) => {
      const storm = on && !reduced;
      setStormed(storm);
      if (storm) setStrike((k) => k + 1);
      setLampLit(on);
    },
    [reduced],
  );

  const lightQuietly = React.useCallback(() => {
    if (lampLit) return;
    setStormed(false);
    setLampLit(true);
  }, [lampLit]);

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

  // The card assembles: each part fades up out of a slight blur, in turn.
  const revealAt = reduced ? 0 : stormed ? REVEAL_AFTER_STORM : REVEAL_QUIET;
  const card: Variants = {
    hidden: { opacity: 0, transition: { duration: 0.3 } },
    shown: {
      opacity: 1,
      transition: {
        duration: reduced ? 0.2 : 0.8,
        ease: EASE.out,
        delay: revealAt,
        delayChildren: revealAt + 0.1,
        staggerChildren: reduced ? 0 : 0.07,
      },
    },
  };
  const part: Variants = reduced
    ? { hidden: { opacity: 0 }, shown: { opacity: 1 } }
    : {
        hidden: { opacity: 0, y: 10, filter: "blur(6px)" },
        shown: {
          opacity: 1,
          y: 0,
          filter: "blur(0px)",
          transition: { duration: 0.7, ease: EASE.out },
        },
      };

  return (
    // Pure black, and nothing else until the lamp is on.
    <div className="relative min-h-dvh overflow-x-hidden bg-black" style={LIGHT_VARS}>
      <Storm strikeKey={strike} />
      <LampLight lit={lampLit} sway={sway} />

      {/* Vignette: the room falls off to black at every edge, so the beam
          reads as the only light in it. */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[6]"
        style={{
          background:
            "radial-gradient(ellipse 70% 75% at 50% 42%, transparent 45%, rgb(0 0 0 / 0.85) 100%)",
        }}
      />

      <PullLamp lit={lampLit} onToggle={toggleLamp} sway={sway} />

      {/* The lamp, the beam and the card are one shot: the top padding gives
          way on a short viewport so the composition still fits without
          scrolling the lamp off the screen. */}
      <main className="relative z-10 mx-auto flex w-full max-w-[27.5rem] flex-col px-5 pb-10 pt-[clamp(10.5rem,27vh,19rem)]">
        <motion.div
          variants={card}
          initial={false}
          animate={lampLit ? "shown" : "hidden"}
          onFocusCapture={lightQuietly}
          className={cn(
            "rounded-2xl p-px transition-shadow duration-1000",
            lampLit
              ? "shadow-[0_60px_140px_-60px_hsl(var(--lamp-glow)/0.5)]"
              : "pointer-events-none",
          )}
          // A 1px gradient border, brightest at the top where the beam lands.
          style={{
            background:
              "linear-gradient(180deg, hsl(var(--lamp) / 0.42), hsl(var(--lamp) / 0.07) 32%, rgb(255 255 255 / 0.05))",
          }}
        >
          <div className="rounded-[15px] bg-[linear-gradient(180deg,rgb(14_17_22/0.88),rgb(6_8_11/0.94))] p-7 shadow-[inset_0_1px_0_hsl(var(--lamp)/0.2)] backdrop-blur-xl">
            <motion.div variants={part}>
              <Link href="/" className="mb-6 inline-block">
                <Wordmark size="lg" descriptor />
              </Link>
            </motion.div>

            <motion.h1
              variants={part}
              className="bg-gradient-to-b from-white to-[hsl(var(--lamp))] bg-clip-text font-display text-[2rem] leading-tight tracking-[-0.02em] text-transparent"
            >
              {mode === "login" ? "Welcome back" : "Create an account"}
            </motion.h1>
            <motion.p variants={part} className="mt-2 text-sm leading-relaxed text-ink-secondary">
              {mode === "login"
                ? "Every action you take from here is written to an append-only ledger with your name on it."
                : "The first account in an organisation becomes its administrator."}
            </motion.p>

            <form onSubmit={submit} className="mt-6 space-y-3.5">
              <motion.div variants={part}>
                <Field label="Email" htmlFor="email" required>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    required
                    data-cursor-native="true"
                    className={INPUT_CLASS}
                  />
                </Field>
              </motion.div>

              {mode === "register" && (
                <>
                  <motion.div variants={part}>
                    <Field label="Display name" htmlFor="name" required>
                      <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                        data-cursor-native="true"
                        className={INPUT_CLASS}
                      />
                    </Field>
                  </motion.div>
                  <motion.div variants={part}>
                    <Field
                      label="Organisation"
                      htmlFor="org"
                      hint="Leave blank to derive it from your email domain."
                    >
                      <Input
                        value={org}
                        onChange={(e) => setOrg(e.target.value)}
                        data-cursor-native="true"
                        className={INPUT_CLASS}
                      />
                    </Field>
                  </motion.div>
                </>
              )}

              <motion.div variants={part}>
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
                    data-cursor-native="true"
                    className={INPUT_CLASS}
                  />
                </Field>
              </motion.div>

              {error && (
                <ErrorState
                  compact
                  title={mode === "login" ? "Sign-in failed" : "Registration failed"}
                  description={error}
                  traceId="auth"
                />
              )}

              <motion.div variants={part} className="pt-1">
                <button
                  type="submit"
                  disabled={pending}
                  className={cn(
                    "group relative h-11 w-full overflow-hidden rounded-lg text-[15px] font-medium text-[#04121d]",
                    "transition-[filter,transform] duration-200 hover:brightness-110 active:scale-[0.99]",
                    "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[hsl(var(--lamp)/0.25)]",
                    "disabled:opacity-60",
                  )}
                  style={{
                    background: "linear-gradient(180deg, hsl(var(--lamp)), hsl(var(--lamp-glow)))",
                    boxShadow:
                      "0 12px 40px -14px hsl(var(--lamp-glow) / 0.75), inset 0 1px 0 rgb(255 255 255 / 0.7)",
                  }}
                >
                  <span className="relative z-10 flex items-center justify-center gap-2">
                    {pending ? "Signing in…" : mode === "login" ? "Sign in" : "Create account"}
                    {!pending && (
                      <ArrowRight className="size-4 transition-transform duration-300 group-hover:translate-x-0.5" />
                    )}
                  </span>
                  {/* a sheen that sweeps across on hover */}
                  <span
                    aria-hidden
                    className="absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-white/45 blur-md transition-transform duration-700 ease-out group-hover:translate-x-[320%]"
                  />
                </button>
              </motion.div>
            </form>

            <motion.div variants={part}>
              <button
                type="button"
                onClick={() => {
                  setMode(mode === "login" ? "register" : "login");
                  setError(null);
                }}
                className="mt-5 text-xs text-ink-tertiary transition-colors hover:text-[hsl(var(--lamp))]"
              >
                {mode === "login" ? (
                  <>
                    No account? <span className="text-ink-secondary underline-offset-4 hover:underline">Create one</span>
                  </>
                ) : (
                  <>
                    Already have an account? <span className="text-ink-secondary underline-offset-4 hover:underline">Sign in</span>
                  </>
                )}
              </button>
            </motion.div>

            {/* demo accounts: one click fills the form */}
            <motion.div variants={part} className="mt-6">
              <div className="mb-2.5 flex items-center gap-3">
                <span className="h-px flex-1 bg-gradient-to-r from-transparent to-white/10" />
                <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-tertiary">
                  <Lock className="size-3" />
                  Demo accounts
                </p>
                <span className="h-px flex-1 bg-gradient-to-l from-transparent to-white/10" />
              </div>
              <ul className="grid grid-cols-4 gap-1.5">
                {DEMO_ACCOUNTS.map(([account, role, description]) => {
                  const active = email === account && mode === "login";
                  return (
                    <li key={account}>
                      <button
                        type="button"
                        title={`${account} - ${description}`}
                        onClick={() => {
                          setMode("login");
                          setEmail(account);
                          setPassword(DEMO_PASSWORD);
                          setError(null);
                        }}
                        className={cn(
                          "flex w-full flex-col items-center gap-1 rounded-lg border px-1 py-2 transition-colors duration-200",
                          active
                            ? "border-[hsl(var(--lamp)/0.45)] bg-[hsl(var(--lamp)/0.06)]"
                            : "border-white/[0.06] bg-white/[0.02] hover:border-white/[0.13] hover:bg-white/[0.04]",
                        )}
                      >
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full transition-colors",
                            active
                              ? "bg-[hsl(var(--lamp))] shadow-[0_0_8px_hsl(var(--lamp-glow))]"
                              : "bg-white/15",
                          )}
                        />
                        <span
                          className={cn(
                            "text-[11px] font-medium transition-colors",
                            active ? "text-ink" : "text-ink-secondary",
                          )}
                        >
                          {role}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2.5 text-center font-mono text-[10px] tracking-[0.06em] text-ink-tertiary">
                password · {DEMO_PASSWORD}
              </p>
            </motion.div>
          </div>
        </motion.div>

        <p
          className={cn(
            "mt-6 text-center text-2xs leading-relaxed text-ink-tertiary transition-opacity duration-1000",
            lampLit ? "opacity-60 delay-1000" : "opacity-0",
          )}
        >
          All seeded data is fictional. Documents are processed through the real
          pipeline - extraction, OCR, chunking, embedding and entity recognition
          all actually run.
        </p>
      </main>

      {/* Film grain over everything: the last touch that makes it read as a
          shot rather than a page. */}
      <div
        aria-hidden
        className={cn(
          "pointer-events-none fixed inset-0 z-40 overflow-hidden transition-opacity duration-1000",
          // Barely there in the dark, so black stays black.
          lampLit ? "opacity-[0.07]" : "opacity-[0.03]",
        )}
      >
        <div className="film-grain" />
      </div>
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
        <div className="flex min-h-dvh items-center justify-center bg-black">
          <span className="font-mono text-2xs uppercase tracking-[0.14em] text-ink-tertiary">
            Loading…
          </span>
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
