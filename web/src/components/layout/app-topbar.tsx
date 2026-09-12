"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronRight,
  Contrast,
  Monitor,
  Moon,
  LogOut,
  Search,
  Sun,
} from "lucide-react";
import { useTheme } from "next-themes";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useResource } from "@/hooks/use-resource";
import type { CaseSummary } from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Kbd, Popover, PopoverContent, PopoverTrigger, Switch } from "@/components/primitives/controls";
import { RiskPill } from "@/components/state/indicators";
import { useCommandPalette } from "@/components/command/command-palette";
import { useDensity } from "@/app/providers";
import { useHotkey, useMounted } from "@/hooks";

export function AppTopbar() {
  const { setOpen } = useCommandPalette();
  useHotkey("/", () => setOpen(true));

  return (
    <header className="flex h-topbar shrink-0 items-center gap-3 border-b border-line-subtle/80 bg-surface-2/70 px-4 shadow-[0_1px_0_rgb(255_255_255_/_0.7)] backdrop-blur-xl lg:px-5">
      <Breadcrumbs />
      <div className="flex-1" />

      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "hidden h-9 items-center gap-2 rounded-md border border-line-subtle bg-surface-2/90 pl-3 pr-1.5 shadow-e1 sm:flex",
          "text-sm text-ink-tertiary transition-colors duration-fast hover:border-line-strong hover:text-ink-secondary",
          "w-56 lg:w-72",
        )}
      >
        <Search className="size-3.5 shrink-0" />
        <span className="flex-1 text-left">Search cases…</span>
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

/** Breadcrumbs - the case segment is a switcher, not a link. */
function Breadcrumbs() {
  const pathname = usePathname();
  const cases = useResource(() => api.listCases(), []);
  const segments = pathname.split("/").filter(Boolean);
  const caseId = segments[0] === "cases" ? segments[1] : null;
  const current = caseId ? (cases.data ?? []).find((c) => c.id === caseId) : null;

  const rootLabel: Record<string, string> = {
    "command-center": "Command Center",
    cases: "Cases",
    review: "Review queue",
    health: "System health",
    settings: "Settings",
  };

  const tab = caseId ? segments[2] : undefined;
  const tabLabel: Record<string, string> = {
    "evidence-map": "Evidence map",
    documents: "Documents",
    timeline: "Timeline",
    findings: "AI findings",
    contradictions: "Contradictions",
    search: "Semantic search",
  };

  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        <li className="shrink-0">
          <Link
            href={segments[0] ? `/${segments[0]}` : "/command-center"}
            className="text-ink-tertiary transition-colors hover:text-ink"
          >
            {rootLabel[segments[0]] ?? "Command Center"}
          </Link>
        </li>
        {current && (
          <>
            <ChevronRight className="size-3.5 shrink-0 text-ink-disabled" aria-hidden />
            <li className="min-w-0">
              <CaseSwitcher currentId={current.id} cases={cases.data ?? []} />
            </li>
          </>
        )}
        {tab && tabLabel[tab] && (
          <>
            <ChevronRight className="size-3.5 shrink-0 text-ink-disabled" aria-hidden />
            <li className="hidden shrink-0 text-ink lg:block" aria-current="page">
              {tabLabel[tab]}
            </li>
          </>
        )}
      </ol>
    </nav>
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
          className="flex min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 font-mono text-sm text-ink transition-colors hover:bg-surface-3"
          aria-label={`Current case ${current.caseNumber}. Switch case.`}
        >
          <span className="truncate">{current.caseNumber}</span>
          <ChevronRight className="size-3 shrink-0 rotate-90 text-ink-tertiary" />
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
                  "flex items-center gap-2 rounded-sm px-2 py-1.5 transition-colors duration-fast",
                  c.id === currentId
                    ? "bg-surface-3"
                    : "hover:bg-surface-3",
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
            <label htmlFor="theme-toggle" className="flex items-center gap-2 text-sm text-ink-secondary">
              <Contrast className="size-3.5 text-ink-tertiary" />
              Light theme
            </label>
            <Switch
              id="theme-toggle"
              checked={mounted ? theme === "light" : false}
              onCheckedChange={(v) => setTheme(v ? "light" : "dark")}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <label htmlFor="density-toggle" className="flex items-center gap-2 text-sm text-ink-secondary">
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
          className="flex items-center gap-2 rounded-sm p-0.5 pr-1.5 transition-colors hover:bg-surface-3"
          aria-label={`Signed in as ${user.name}, ${user.role}`}
        >
          <span className="flex size-6 items-center justify-center rounded-xs bg-accent/15 font-mono text-2xs font-semibold text-accent">
            {user.initials}
          </span>
          <span className="hidden font-mono text-2xs uppercase tracking-[0.08em] text-ink-tertiary xl:block">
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
        <Button
          size="sm"
          variant="secondary"
          className="mt-3 w-full"
          onClick={() => void logout()}
        >
          <LogOut />
          Sign out
        </Button>
      </PopoverContent>
    </Popover>
  );
}
