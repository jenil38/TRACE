"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Building2,
  ChevronDown,
  Contrast,
  FlaskConical,
  Gauge,
  LogOut,
  Monitor,
  Moon,
  ScrollText,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { useTheme } from "next-themes";
import { api } from "@/lib/api";
import {
  TravellingIndicator,
  useTravellingIndicator,
} from "@/components/motion/traveller";
import { useAuth } from "@/lib/auth";
import { useResource } from "@/hooks/use-resource";
import type { CaseSummary } from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import {
  Kbd,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
} from "@/components/primitives/controls";
import { RiskPill } from "@/components/state/indicators";
import { useCommandPalette } from "@/components/command/command-palette";
import { useDensity } from "@/app/providers";
import { Wordmark } from "@/components/layout/mark";
import { BRAND } from "@/lib/brand";
import { useChord, useHotkey, useMounted } from "@/hooks";

/**
 * The console: one horizontal bar across the top of the product.
 *
 * This replaces a 240px left rail. The rail was a vertical list of nine
 * destinations given a permanent sixth of the viewport, on screens whose actual
 * subject - a case, a document, a graph - is horizontal and wants every pixel
 * of width it can get. A console costs 56px of height once, returns that width
 * to the work, and matches how the product is really used: people live inside
 * one case for an hour, and navigate between sections rarely.
 *
 * Four destinations are named. The five operational ones sit behind `Ops`,
 * because a tab bar that lists every route is a sitemap, not a hierarchy - and
 * an analyst who cannot read the audit trail should not be shown it at all.
 */

const PRIMARY = [
  { href: "/command-center", label: "Command", key: "c", permission: null },
  { href: "/cases", label: "Cases", key: null, permission: null },
  { href: "/review", label: "Review", key: "r", permission: "review:read" },
  { href: "/policies", label: "Policy", key: "p", permission: null },
] as const;

const OPS = [
  { href: "/lab", label: "Evaluation Lab", icon: FlaskConical, permission: "ops:read" },
  { href: "/observability", label: "Observability", icon: Gauge, permission: "ops:read" },
  { href: "/audit", label: "Audit trail", icon: ScrollText, permission: "ops:read" },
  { href: "/health", label: "System health", icon: Activity, permission: "ops:read" },
  { href: "/admin", label: "Administration", icon: Building2, permission: "org:manage_users" },
] as const;

export function AppConsole() {
  const { setOpen } = useCommandPalette();
  const router = useRouter();
  const pathname = usePathname();
  const { can } = useAuth();

  // Keyed on the path so the marker re-measures on navigation, and on the
  // permission set because a hidden section changes the strip's geometry.
  const { containerRef: navRef, box: navBox } = useTravellingIndicator<HTMLElement>(pathname);

  useHotkey("/", () => setOpen(true));
  useChord(
    "g",
    React.useMemo(
      () => ({
        c: () => router.push("/command-center"),
        r: () => router.push("/review"),
        h: () => router.push("/health"),
        p: () => router.push("/policies"),
        e: () => router.push("/lab"),
        o: () => router.push("/observability"),
        a: () => router.push("/audit"),
      }),
      [router],
    ),
  );

  // Badge counts are live, not decorative: an analyst decides where to look
  // next from these numbers.
  const cases = useResource(() => api.listCases(), []);
  const review = useResource(
    () => (can("review:read") ? api.reviewQueue() : Promise.resolve([])),
    [],
  );
  const openCases = (cases.data ?? []).filter(
    (c) => !["DECIDED", "CLOSED", "WITHDRAWN"].includes(c.state),
  ).length;
  const pendingReviews = (review.data ?? []).filter((r) => r.status === "PENDING").length;
  const badgeFor = (href: string) =>
    href === "/cases" ? openCases : href === "/review" ? pendingReviews : null;

  const opsVisible = OPS.filter((o) => !o.permission || can(o.permission));
  const opsActive = opsVisible.some((o) => pathname.startsWith(o.href));

  return (
    <header className="relative z-30 flex h-topbar shrink-0 items-center gap-1 border-b border-line-subtle bg-surface-1/92 px-3 backdrop-blur-xl lg:px-4">
      {/* The brass hairline under the console is the product's horizon line:
          every screen hangs off it. */}
      <span aria-hidden className="rule-brass absolute inset-x-0 bottom-0 opacity-60" />

      <Link
        href="/"
        aria-label={`${BRAND.name} - home`}
        className="mr-2 shrink-0 lg:mr-4"
      >
        <Wordmark size="sm" />
      </Link>

      <nav
        ref={navRef}
        aria-label="Primary"
        className="relative hidden min-w-0 items-center gap-0.5 md:flex"
      >
        {/* The active marker is a rule sitting *on* the console's own bottom
            edge, so the section reads as cut into the bar. It is one element
            that slides between sections rather than being redrawn in place. */}
        <TravellingIndicator box={navBox} className="inset-y-0">
          <span aria-hidden className="absolute inset-x-2 bottom-0 h-[2px] bg-accent" />
        </TravellingIndicator>
        {PRIMARY.filter((i) => !i.permission || can(i.permission)).map((item) => {
          const active = pathname.startsWith(item.href);
          const badge = badgeFor(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              data-traveller={active ? "active" : undefined}
              className={cn(
                "relative z-10 flex h-topbar items-center gap-1.5 px-3 font-mono text-2xs uppercase tracking-[0.16em] transition-colors duration-fast",
                active ? "text-accent" : "text-ink-tertiary hover:text-ink",
              )}
            >
              {item.label}
              {badge !== null && badge > 0 && (
                <span
                  className={cn(
                    "tabular",
                    active ? "text-accent/70" : "text-ink-disabled",
                  )}
                >
                  {badge}
                </span>
              )}
            </Link>
          );
        })}

        {opsVisible.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={cn(
                  "relative flex h-topbar items-center gap-1 px-3 font-mono text-2xs uppercase tracking-[0.16em] transition-colors duration-fast",
                  opsActive ? "text-accent" : "text-ink-tertiary hover:text-ink",
                )}
              >
                Ops
                <ChevronDown className="size-3" />
                {opsActive && (
                  <span
                    aria-hidden
                    className="absolute inset-x-2 bottom-0 h-[2px] bg-accent"
                  />
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-60 p-1">
              {opsVisible.map((o) => (
                <Link
                  key={o.href}
                  href={o.href}
                  className={cn(
                    "flex items-center gap-2.5 px-2.5 py-2 text-sm transition-colors duration-fast",
                    pathname.startsWith(o.href)
                      ? "bg-accent/10 text-accent"
                      : "text-ink-secondary hover:bg-surface-3 hover:text-ink",
                  )}
                >
                  <o.icon className="size-3.5 shrink-0 opacity-70" />
                  {o.label}
                </Link>
              ))}
            </PopoverContent>
          </Popover>
        )}
      </nav>

      <div className="flex-1" />

      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "hidden h-8 items-center gap-2 border border-line-subtle bg-surface-2/80 pl-2.5 pr-1.5 sm:flex",
          "font-mono text-2xs uppercase tracking-[0.14em] text-ink-tertiary",
          "transition-colors duration-fast hover:border-accent/40 hover:text-ink-secondary",
          "w-44 lg:w-56",
        )}
      >
        <Search className="size-3.5 shrink-0" />
        <span className="flex-1 text-left">Search</span>
        <Kbd>⌘K</Kbd>
      </button>
      <Button
        variant="ghost"
        size="icon"
        className="sm:hidden"
        onClick={() => setOpen(true)}
        aria-label="Search"
      >
        <Search />
      </Button>

      <AppearanceMenu />
      <UserChip />
    </header>
  );
}

/**
 * The context strip: shown only where there is context to show.
 *
 * On a case route this carries the case switcher and the current view. On every
 * other route it renders nothing at all rather than an empty bar - a chrome
 * element that is always present but usually empty is how an interface
 * accumulates furniture.
 */
export function ContextStrip() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const caseId = segments[0] === "cases" ? segments[1] : null;
  const cases = useResource(() => (caseId ? api.listCases() : Promise.resolve([])), [caseId]);
  const current = caseId ? (cases.data ?? []).find((c) => c.id === caseId) : null;

  const tab = caseId ? segments[2] : undefined;
  const tabLabel: Record<string, string> = {
    "evidence-map": "Evidence map",
    documents: "Documents",
    timeline: "Timeline",
    findings: "AI findings",
    contradictions: "Contradictions",
    search: "Semantic search",
    brief: "Case brief",
    decision: "Decision",
  };

  if (!current) return null;

  return (
    <div className="relative z-20 flex h-8 shrink-0 items-center gap-2 border-b border-line-subtle bg-base/70 px-3 backdrop-blur-sm lg:px-4">
      <Link
        href="/cases"
        className="font-mono text-2xs uppercase tracking-[0.18em] text-ink-tertiary transition-colors hover:text-ink"
      >
        Cases
      </Link>
      <span aria-hidden className="text-ink-disabled">
        /
      </span>
      <CaseSwitcher currentId={current.id} cases={cases.data ?? []} />
      {tab && tabLabel[tab] && (
        <>
          <span aria-hidden className="text-ink-disabled">
            /
          </span>
          <span className="hidden font-mono text-2xs uppercase tracking-[0.18em] text-ink-secondary lg:block">
            {tabLabel[tab]}
          </span>
        </>
      )}
    </div>
  );
}

function CaseSwitcher({
  currentId,
  cases,
}: {
  currentId: string;
  cases: CaseSummary[];
}) {
  const [open, setOpen] = React.useState(false);
  const current = cases.find((c) => c.id === currentId);
  if (!current) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex min-w-0 items-center gap-1.5 px-1 font-mono text-2xs uppercase tracking-[0.14em] text-accent transition-colors hover:text-accent-hover"
          aria-label={`Current case ${current.caseNumber}. Switch case.`}
        >
          <span className="truncate">{current.caseNumber}</span>
          <ChevronDown className="size-3 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-1.5">
        <p className="label-micro px-1.5 pb-1.5 pt-1">Switch case</p>
        <ul className="max-h-80 space-y-0.5 overflow-y-auto">
          {cases.map((c) => (
            <li key={c.id}>
              <Link
                href={`/cases/${c.id}`}
                onClick={() => setOpen(false)}
                className={cn(
                  "flex items-center gap-2 px-2 py-1.5 transition-colors duration-fast",
                  c.id === currentId ? "bg-accent/10" : "hover:bg-surface-3",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-ink">{c.title}</span>
                  <span className="block font-mono text-2xs text-ink-tertiary">
                    {c.caseNumber}
                  </span>
                </span>
                {c.riskBand && c.riskScore !== null && (
                  <RiskPill band={c.riskBand} score={c.riskScore} size="xs" />
                )}
              </Link>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function AppearanceMenu() {
  const { theme, setTheme } = useTheme();
  const { density, setDensity } = useDensity();
  const mounted = useMounted();

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Appearance settings">
          {mounted && theme === "light" ? <Sun /> : <Moon />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3">
        <p className="label-micro mb-2.5">Appearance</p>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="theme-toggle"
              className="flex items-center gap-2 text-sm text-ink-secondary"
            >
              <Contrast className="size-3.5 text-ink-tertiary" />
              Paper theme
            </label>
            <Switch
              id="theme-toggle"
              checked={mounted ? theme === "light" : false}
              onCheckedChange={(v) => setTheme(v ? "light" : "dark")}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="density-toggle"
              className="flex items-center gap-2 text-sm text-ink-secondary"
            >
              <Monitor className="size-3.5 text-ink-tertiary" />
              Compact density
            </label>
            <Switch
              id="density-toggle"
              checked={density === "compact"}
              onCheckedChange={(v) => setDensity(v ? "compact" : "default")}
            />
          </div>
        </div>

        <p className="mt-3 border-t border-line-subtle pt-2.5 text-2xs leading-relaxed text-ink-tertiary">
          Motion follows your system reduced-motion setting. Spatial views fall
          back to lists automatically.
        </p>
      </PopoverContent>
    </Popover>
  );
}

function UserChip() {
  const { user, logout } = useAuth();
  if (!user) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 p-0.5 pr-1 transition-colors hover:bg-surface-3"
          aria-label={`Signed in as ${user.name}, ${user.role}`}
        >
          <span className="flex size-6 items-center justify-center border border-accent/35 bg-accent/10 font-mono text-[9px] font-medium tracking-[0.06em] text-accent">
            {user.initials}
          </span>
          <span className="hidden font-mono text-[9px] uppercase tracking-[0.18em] text-ink-tertiary xl:block">
            {user.role.replace("_", " ")}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3">
        <p className="text-sm text-ink">{user.name}</p>
        <p className="mt-0.5 truncate font-mono text-2xs text-ink-tertiary">
          {user.email}
        </p>
        <dl className="mt-3 space-y-1 border-t border-line-subtle pt-2.5">
          <div className="flex justify-between gap-2">
            <dt className="text-xs text-ink-tertiary">Role</dt>
            <dd className="font-mono text-xs text-ink">{user.role}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-xs text-ink-tertiary">Authority limit</dt>
            <dd className="font-mono text-xs text-ink">
              {new Intl.NumberFormat("en-GB", {
                style: "currency",
                currency: "GBP",
                maximumFractionDigits: 0,
              }).format(user.authorityLimit)}
            </dd>
          </div>
        </dl>
        <p className="mt-2.5 text-2xs leading-relaxed text-ink-tertiary">
          Every action you take is written to the case ledger under this name.
        </p>
        <div className="mt-3 flex gap-1.5">
          <Button asChild size="sm" variant="secondary" className="flex-1">
            <Link href="/settings">
              <Settings />
              Settings
            </Link>
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void logout()}>
            <LogOut />
            Sign out
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
