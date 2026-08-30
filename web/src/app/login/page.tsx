"use client";

import * as React from "react";
import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, Lock } from "lucide-react";
import { API_BASE, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { DUR, EASE } from "@/lib/motion";
import { Button } from "@/components/primitives/button";
import { FieldCanvas } from "@/components/field/field-canvas";
import { Field, Input } from "@/components/primitives/controls";
import { Wordmark } from "@/components/layout/mark";
import { PullLamp } from "@/components/auth/pull-lamp";
import { ErrorState } from "@/components/feedback/states";

const DEMO_ACCOUNTS = [
  ["priya@northgate-assurance.test", "Analyst", "owns cases, uploads, asks the copilot"],
  ["marcus@northgate-assurance.test", "Reviewer", "works the queue, decides, sees the audit log"],
  ["admin@northgate-assurance.test", "Admin", "everything, including delete"],
  ["viewer@northgate-assurance.test", "Read-only", "reads; every mutation is refused"],
];
const DEMO_PASSWORD = "Investigate2024";

function LoginForm() {
  const { login, register, user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || "/command-center";

  const [mode, setMode] = React.useState<"login" | "register">("login");
  const [lampLit, setLampLit] = React.useState(false);
  const [email, setEmail] = React.useState("priya@northgate-assurance.test");
  const [password, setPassword] = React.useState(DEMO_PASSWORD);
  const [name, setName] = React.useState("");
  const [org, setOrg] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    if (user) router.replace(next);
  }, [user, router, next]);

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
    <div className="relative flex min-h-dvh overflow-hidden">
      {/* The same environment as the product, so signing in reads as entering
          the workspace rather than crossing into a different application. */}
      <FieldCanvas intensity={0.85} />

      {/* Warm wash from the lamp. Sits above the field but below the form, so
          the light falls *on* the page rather than tinting the text. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-[5] transition-opacity duration-700 ease-out"
        style={{
          opacity: lampLit ? 1 : 0,
          background:
            "radial-gradient(70% 50% at 50% -6%, hsl(var(--signal-warm) / 0.10), transparent 70%)",
        }}
      />

      {/* left: the form. Contrast is unchanged by the lamp — the light adds
          atmosphere, never legibility, so signing in works with it off. */}
      <div className="relative z-10 flex w-full flex-col justify-center px-6 pb-12 pt-36 lg:w-[32rem] lg:px-12 lg:pt-40">
        {/* The lamp hangs over this column, not the viewport: centred globally
            it fell across the demo-account panel on the right. */}
        <PullLamp lit={lampLit} onToggle={setLampLit} />
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: DUR.slow, ease: EASE.out }}
        >
          <Link href="/" className="mb-10 inline-block">
            <Wordmark size="lg" descriptor />
          </Link>

          <h1 className="font-display text-3xl leading-tight tracking-[-0.015em] text-ink">
            {mode === "login" ? "Sign in" : "Create an account"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
            {mode === "login"
              ? "Every action you take from here is written to an append-only ledger with your name on it."
              : "The first account in an organisation becomes its administrator."}
          </p>

          <form onSubmit={submit} className="mt-8 space-y-4">
            <Field label="Email" htmlFor="email" required>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                required
                data-cursor-native="true"
              />
            </Field>

            {mode === "register" && (
              <>
                <Field label="Display name" htmlFor="name" required>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    data-cursor-native="true"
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
                    data-cursor-native="true"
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
                data-cursor-native="true"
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

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              disabled={pending}
            >
              {pending ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
              {!pending && <ArrowRight />}
            </Button>
          </form>

          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError(null);
            }}
            className="mt-5 text-xs text-ink-tertiary transition-colors hover:text-ink"
          >
            {mode === "login"
              ? "No account? Create one"
              : "Already have an account? Sign in"}
          </button>
        </motion.div>
      </div>

      {/* right: demo accounts */}
      <div className="relative z-10 hidden flex-1 border-l border-line-subtle lg:block">
        <div className="field-grid absolute inset-0 opacity-50" aria-hidden />
        <div className="relative flex h-full flex-col justify-center px-12">
          <p className="label-micro mb-4 flex items-center gap-2">
            <Lock className="size-3" />
            Demonstration accounts
          </p>
          <p className="mb-6 max-w-md text-sm leading-relaxed text-ink-secondary">
            Four roles, one seeded case. Sign in as each to see the permission
            model actually refuse things — the read-only account cannot upload,
            the analyst cannot decide, and only the reviewer can clear the queue.
          </p>

          <ul className="max-w-lg space-y-2">
            {DEMO_ACCOUNTS.map(([account, role, description]) => (
              <li key={account}>
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setEmail(account);
                    setPassword(DEMO_PASSWORD);
                    setError(null);
                  }}
                  className="group flex w-full items-center gap-3 rounded-sm border border-line-subtle bg-surface-2 px-3 py-2.5 text-left transition-colors duration-fast hover:border-line hover:bg-surface-3"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-xs text-ink">
                      {account}
                    </span>
                    <span className="block truncate text-2xs text-ink-tertiary">
                      {description}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-xs border border-line bg-surface-4 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-ink-secondary">
                    {role}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          <p className="mt-5 font-mono text-2xs text-ink-tertiary">
            password · {DEMO_PASSWORD}
          </p>
          <p className="mt-6 max-w-md text-2xs leading-relaxed text-ink-tertiary">
            All seeded data is fictional. Documents are generated at seed time and
            processed through the real pipeline — extraction, OCR, chunking,
            embedding and entity recognition all actually run.
          </p>
        </div>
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
        <div className="flex min-h-dvh items-center justify-center bg-base">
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
