"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  Activity,
  BookMarked,
  Boxes,
  Building2,
  ChevronsLeft,
  FlaskConical,
  Gauge,
  LayoutGrid,
  PanelLeft,
  ScrollText,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/primitives/tooltip";
import { Mark, Wordmark } from "@/components/layout/mark";
import { BRAND } from "@/lib/brand";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useChord, useHotkey, useIsDesktop, usePersistedState } from "@/hooks";
import { useResource } from "@/hooks/use-resource";

const NAV = [
  { href: "/command-center", label: "Command Center", icon: LayoutGrid, key: "c", permission: null },
  { href: "/cases", label: "Cases", icon: Boxes, key: null, permission: null },
  { href: "/review", label: "Review", icon: ShieldCheck, key: "r", permission: "review:read" },
  { href: "/policies", label: "Policy library", icon: BookMarked, key: "p", permission: null },
  { href: "/lab", label: "Evaluation Lab", icon: FlaskConical, key: "e", permission: "ops:read" },
  { href: "/observability", label: "Observability", icon: Gauge, key: "o", permission: "ops:read" },
  { href: "/audit", label: "Audit trail", icon: ScrollText, key: "a", permission: "ops:read" },
  { href: "/health", label: "System Health", icon: Activity, key: "h", permission: "ops:read" },
  { href: "/admin", label: "Administration", icon: Building2, key: null, permission: "org:manage_users" },
] as const;

export function AppRail() {
  const pathname = usePathname();
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const [collapsedPref, setCollapsed] = usePersistedState("eci.rail", false);

  // Auto-collapse below 1280px regardless of preference.
  const collapsed = collapsedPref || !isDesktop;

  useHotkey("mod+b", () => setCollapsed((c) => !c));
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
  const { can } = useAuth();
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

  return (
    <nav
      aria-label="Primary"
      data-collapsed={collapsed}
      className={cn(
        "hidden shrink-0 flex-col border-r border-line-subtle bg-surface-1 md:flex",
        "transition-[width] duration-base ease-out",
        collapsed ? "w-14" : "w-rail",
      )}
    >
      <div
        className={cn(
          "flex h-topbar shrink-0 items-center border-b border-line-subtle",
          collapsed ? "justify-center px-2" : "px-3",
        )}
      >
        <Link
          href="/"
          className="min-w-0 rounded-sm"
          aria-label={`${BRAND.name} - home`}
        >
          {collapsed ? <Mark className="size-[22px] shrink-0" /> : <Wordmark descriptor />}
        </Link>
      </div>

      {/* A destination the user cannot open is hidden rather than shown and
          then refused: the rail is a map of what this role can actually do. */}
      <ul className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {NAV.filter((item) => !item.permission || can(item.permission)).map((item) => {
          const active = pathname.startsWith(item.href);
          const badge = badgeFor(item.href);
          const link = (
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group relative flex h-9 items-center gap-2.5 rounded-sm px-2.5",
                "text-sm transition-colors duration-fast",
                active
                  ? "bg-surface-3 text-ink"
                  : "text-ink-secondary hover:bg-surface-2 hover:text-ink",
                collapsed && "justify-center px-0",
              )}
            >
              {active && (
                <motion.span
                  layoutId="rail-active"
                  transition={SPRING}
                  className="absolute left-0 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-full bg-accent"
                />
              )}
              <item.icon
                className={cn(
                  "size-4 shrink-0 transition-colors",
                  active ? "text-accent" : "text-ink-tertiary group-hover:text-ink-secondary",
                )}
              />
              {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
              {!collapsed && badge !== null && badge > 0 && (
                <span
                  className={cn(
                    "shrink-0 rounded-xs px-1 font-mono text-2xs tabular",
                    item.href === "/review"
                      ? "bg-accent/15 text-accent"
                      : "bg-surface-4 text-ink-tertiary",
                  )}
                >
                  {badge}
                </span>
              )}
              {collapsed && badge !== null && badge > 0 && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute right-1.5 top-1.5 size-1.5 rounded-full",
                    item.href === "/review" ? "bg-accent" : "bg-ink-tertiary",
                  )}
                />
              )}
            </Link>
          );

          return (
            <li key={item.href}>
              {collapsed ? (
                <Tooltip
                  side="right"
                  content={
                    <span>
                      {item.label}
                      {badge ? ` · ${badge}` : ""}
                    </span>
                  }
                >
                  {link}
                </Tooltip>
              ) : (
                link
              )}
            </li>
          );
        })}
      </ul>

      <div className="space-y-0.5 border-t border-line-subtle p-2">
        <Link
          href="/settings"
          className={cn(
            "flex h-9 items-center gap-2.5 rounded-sm px-2.5 text-sm text-ink-secondary transition-colors duration-fast hover:bg-surface-2 hover:text-ink",
            collapsed && "justify-center px-0",
          )}
        >
          <Settings className="size-4 shrink-0 text-ink-tertiary" />
          {!collapsed && "Settings"}
        </Link>
        {isDesktop && (
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            className={cn(
              "flex h-8 w-full items-center gap-2.5 rounded-sm px-2.5 text-xs text-ink-tertiary transition-colors duration-fast hover:bg-surface-2 hover:text-ink-secondary",
              collapsed && "justify-center px-0",
            )}
          >
            {collapsed ? (
              <PanelLeft className="size-3.5" />
            ) : (
              <>
                <ChevronsLeft className="size-3.5" />
                Collapse
              </>
            )}
          </button>
        )}
      </div>
    </nav>
  );
}
