"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BookMarked,
  Boxes,
  Building2,
  FlaskConical,
  Gauge,
  LayoutGrid,
  MoreHorizontal,
  ScrollText,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Drawer, DrawerContent, DrawerTrigger } from "@/components/primitives/dialog";
import { useResource } from "@/hooks/use-resource";

/** Thumb-reachable primaries. Four is the limit before the targets get too
 *  narrow to hit reliably; everything else lives behind More. */
const PRIMARY = [
  { href: "/command-center", label: "Center", icon: LayoutGrid, permission: null },
  { href: "/cases", label: "Cases", icon: Boxes, permission: null },
  { href: "/review", label: "Review", icon: ShieldCheck, permission: "review:read" },
] as const;

const SECONDARY = [
  { href: "/policies", label: "Policy library", icon: BookMarked, permission: null },
  { href: "/lab", label: "Evaluation Lab", icon: FlaskConical, permission: "ops:read" },
  { href: "/observability", label: "Observability", icon: Gauge, permission: "ops:read" },
  { href: "/audit", label: "Audit trail", icon: ScrollText, permission: "ops:read" },
  { href: "/health", label: "System health", icon: Activity, permission: "ops:read" },
  { href: "/admin", label: "Administration", icon: Building2, permission: "org:manage_users" },
  { href: "/settings", label: "Settings", icon: Settings, permission: null },
] as const;

/**
 * Mobile is not a shrunk desktop: primary navigation moves to a thumb-reachable
 * bottom bar, and the rail is not rendered at all below 768px.
 *
 * Every destination the desktop rail offers is reachable here — through More
 * when it does not fit — because a screen that exists only on desktop is a
 * screen mobile users are told about and cannot open.
 */
export function MobileTabBar() {
  const pathname = usePathname();
  const { can } = useAuth();
  const [more, setMore] = React.useState(false);

  const review = useResource(
    () => (can("review:read") ? api.reviewQueue() : Promise.resolve([])),
    [],
  );
  const pending = (review.data ?? []).filter((r) => r.status === "PENDING").length;

  const allowed = (permission: string | null) => !permission || can(permission);
  const primary = PRIMARY.filter((i) => allowed(i.permission));
  const secondary = SECONDARY.filter((i) => allowed(i.permission));

  // Close the sheet on navigation — otherwise it stays over the page it opened.
  React.useEffect(() => setMore(false), [pathname]);

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 flex h-14 items-stretch border-t border-line-subtle bg-surface-1/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      {primary.map((item) => {
        const active = pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex flex-1 flex-col items-center justify-center gap-1 text-2xs transition-colors",
              active ? "text-accent" : "text-ink-tertiary",
            )}
          >
            {active && (
              <span
                aria-hidden
                className="absolute inset-x-5 top-0 h-[2px] rounded-full bg-accent"
              />
            )}
            <item.icon className="size-[18px]" />
            {item.label}
            {item.href === "/review" && pending > 0 && (
              <span
                aria-hidden
                className="absolute right-1/2 top-2 translate-x-3 rounded-full bg-accent px-1 font-mono text-[9px] text-accent-contrast"
              >
                {pending}
              </span>
            )}
          </Link>
        );
      })}

      <Drawer open={more} onOpenChange={setMore}>
        <DrawerTrigger asChild>
          <button
            type="button"
            aria-label="More destinations"
            aria-expanded={more}
            className={cn(
              "flex flex-1 flex-col items-center justify-center gap-1 text-2xs transition-colors",
              secondary.some((i) => pathname.startsWith(i.href))
                ? "text-accent"
                : "text-ink-tertiary",
            )}
          >
            <MoreHorizontal className="size-[18px]" />
            More
          </button>
        </DrawerTrigger>
        <DrawerContent
          side="bottom"
          title="More"
          className="pb-[env(safe-area-inset-bottom)]"
        >
          <ul className="p-2">
            {secondary.map((item) => {
              const active = pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-12 items-center gap-3 rounded-sm px-3 text-sm transition-colors",
                      active
                        ? "bg-surface-3 text-ink"
                        : "text-ink-secondary hover:bg-surface-2 hover:text-ink",
                    )}
                  >
                    <item.icon
                      className={cn(
                        "size-4 shrink-0",
                        active ? "text-accent" : "text-ink-tertiary",
                      )}
                    />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </DrawerContent>
      </Drawer>
    </nav>
  );
}
