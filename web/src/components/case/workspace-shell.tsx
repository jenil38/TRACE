"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bot,
  Boxes,
  ClipboardList,
  Clock,
  FileStack,
  FileText,
  Gavel,
  Network,
  Maximize2,
  Minimize2,
  Radio,
  Search,
} from "lucide-react";
import {
  TravellingIndicator,
  useTravellingIndicator,
} from "@/components/motion/traveller";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Drawer, DrawerContent, DrawerTrigger } from "@/components/primitives/dialog";
import { Tooltip } from "@/components/primitives/tooltip";
import { CaseHeader } from "@/components/case/case-header";
import { EvidenceRail } from "@/components/case/evidence-rail";
import { IntelligenceRail } from "@/components/case/intelligence-rail";
import { useCaseData } from "@/components/case/case-data";
import { useHotkey, useIsDesktop, usePersistedState } from "@/hooks";
import { ResizeHandle } from "@/components/spatial/resize-handle";
import { field } from "@/components/field/field-store";
import { TraceProvider } from "@/components/spatial/trace-line";

const TABS = [
  { slug: "evidence-map", label: "Evidence map", icon: Network },
  { slug: "documents", label: "Documents", icon: FileText },
  { slug: "timeline", label: "Timeline", icon: Clock },
  { slug: "findings", label: "AI findings", icon: FileStack },
  { slug: "contradictions", label: "Contradictions", icon: AlertTriangle },
  { slug: "search", label: "Semantic search", icon: Search },
  { slug: "decision", label: "Decision", icon: Gavel },
  { slug: "brief", label: "Case brief", icon: ClipboardList },
] as const;

/**
 * Three-zone workspace. Both rails collapse independently and persist per user;
 * below 1280px they become drawers, and below 768px the whole thing becomes
 * three tab-switched full-screen views.
 */
export function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const [leftPref, setLeft] = usePersistedState("eci.rail.left", true);
  const [rightPref, setRight] = usePersistedState("eci.rail.right", true);
  const [leftW, setLeftW] = usePersistedState("eci.rail.left.w", 240);
  const [rightW, setRightW] = usePersistedState("eci.rail.right.w", 360);

  // Focus mode: both rails out, the field dimmed, the centre pane alone. The
  // rails' open/closed preference is untouched, so leaving focus restores the
  // workspace exactly as the user had arranged it.
  const [focus, setFocus] = React.useState(false);

  const {
    caseId,
    detail,
    documents,
    findings,
    contradictions,
    streaming,
    processingCount,
  } = useCaseData();

  const left = leftPref && isDesktop && !focus;
  const right = rightPref && isDesktop && !focus;

  const activeTab =
    TABS.find((t) => pathname.endsWith(`/${t.slug}`))?.slug ?? "evidence-map";

  useHotkey("[", () => setLeft((v) => !v));
  useHotkey("]", () => setRight((v) => !v));
  useHotkey("f", () => setFocus((v) => !v));

  // The environment recedes while the analyst is reading. This is the only
  // place the field is dimmed from the product side.
  React.useEffect(() => {
    field.setDimmed(focus);
    return () => field.setDimmed(false);
  }, [focus]);

  // 1-6 switch centre tab. One listener, not six hooks in a loop.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1 || n > TABS.length) return;
      e.preventDefault();
      router.push(`/cases/${caseId}/${TABS[n - 1].slug}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, caseId]);

  const counts: Record<string, number | undefined> = {
    documents: documents.length || undefined,
    findings: findings.filter((f) => f.status === "PROPOSED").length || undefined,
    contradictions:
      contradictions.filter((c) => c.status === "OPEN").length || undefined,
  };

  // Re-measured when the active tab changes and when the count badges arrive,
  // since a badge widens the tab the indicator is sitting on.
  const { containerRef: tabStripRef, box: tabBox } =
    useTravellingIndicator<HTMLElement>(`${activeTab}:${JSON.stringify(counts)}`);

  if (!detail) return null;

  return (
    <TraceProvider>
    <div className="flex h-full min-h-0 flex-col">
      <CaseHeader
        leftOpen={left}
        rightOpen={right}
        onToggleLeft={() => setLeft((v) => !v)}
        onToggleRight={() => setRight((v) => !v)}
      />

      <div className="flex min-h-0 flex-1">
        {/* ---------------------------------------------------- left rail -- */}
        <aside
          aria-label="Evidence"
          style={{ width: left ? leftW : 0 }}
          className={cn(
            "shrink-0 overflow-hidden border-r border-line-subtle bg-surface-1/85",
            "hidden lg:block",
            // Only animate the collapse. Animating width while dragging would
            // make the rail lag the pointer by a whole transition.
            left ? "" : "border-r-0 transition-[width] duration-base ease-out",
          )}
        >
          {left && <EvidenceRail />}
        </aside>
        {left && (
          <ResizeHandle
            side="left"
            label="Resize evidence rail"
            value={leftW}
            onChange={setLeftW}
            min={200}
            max={460}
          />
        )}

        {/* ------------------------------------------------- centre pane -- */}
        <section aria-label="Workspace" className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line-subtle px-2 scrollbar-none">
            <div className="flex shrink-0 items-center gap-1 lg:hidden">
              <Drawer>
                <DrawerTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Open evidence rail">
                    <Boxes />
                  </Button>
                </DrawerTrigger>
                <DrawerContent side="left" title="Evidence">
                  <EvidenceRail />
                </DrawerContent>
              </Drawer>
            </div>

            <nav
              ref={tabStripRef}
              aria-label="Case views"
              className="relative flex items-center gap-0.5"
            >
              {/* One travelling selection: a plate and the rule on the
                  console's bottom edge move together as a single object. */}
              <TravellingIndicator
                box={tabBox}
                className="inset-y-0 border-x border-t border-line-subtle bg-surface-2"
              >
                <span aria-hidden className="absolute inset-x-0 bottom-0 h-[2px] bg-accent" />
              </TravellingIndicator>
              {TABS.map((t) => {
                const active = activeTab === t.slug;
                return (
                  <Link
                    key={t.slug}
                    href={`/cases/${caseId}/${t.slug}`}
                    aria-current={active ? "page" : undefined}
                    data-traveller={active ? "active" : undefined}
                    className={cn(
                      "relative z-10 flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5",
                      "text-xs transition-colors duration-fast",
                      active ? "text-ink" : "text-ink-tertiary hover:text-ink-secondary",
                    )}
                  >
                    <t.icon className="size-3.5" />
                    {t.label}
                    {counts[t.slug] !== undefined && (
                      <span
                        className={cn(
                          "px-1 font-mono text-[9px] tabular",
                          t.slug === "contradictions"
                            ? "bg-status-critical/15 text-status-critical"
                            : "bg-surface-4 text-ink-tertiary",
                        )}
                      >
                        {counts[t.slug]}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>

            <div className="flex-1" />

            {/* live connection state - a stalled pipeline must be visible */}
            {(streaming || processingCount > 0) && (
              <Tooltip
                content={
                  streaming
                    ? `Live updates connected${processingCount ? ` · ${processingCount} document(s) processing` : ""}`
                    : "Live stream unavailable - polling for updates instead"
                }
              >
                <span
                  className={cn(
                    "hidden shrink-0 items-center gap-1.5 rounded-xs border px-1.5 py-0.5 font-mono text-2xs md:inline-flex",
                    streaming
                      ? "border-accent/30 bg-accent/[0.07] text-accent"
                      : "border-line bg-surface-3 text-ink-tertiary",
                  )}
                >
                  <Radio className="size-2.5" />
                  {processingCount > 0 ? `${processingCount} processing` : "live"}
                </span>
              </Tooltip>
            )}

            <Tooltip content={focus ? "Leave focus mode (F)" : "Focus mode - hide both rails (F)"}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-pressed={focus}
                aria-label={focus ? "Leave focus mode" : "Enter focus mode"}
                onClick={() => setFocus((v) => !v)}
                className="hidden shrink-0 lg:inline-flex"
              >
                {focus ? <Minimize2 /> : <Maximize2 />}
              </Button>
            </Tooltip>

            <div className="shrink-0 lg:hidden">
              <Drawer>
                <DrawerTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Open AI copilot">
                    <Bot />
                  </Button>
                </DrawerTrigger>
                <DrawerContent side="right" title="Case intelligence">
                  <IntelligenceRail />
                </DrawerContent>
              </Drawer>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        </section>

        {/* --------------------------------------------------- right rail -- */}
        {right && (
          <ResizeHandle
            side="right"
            label="Resize intelligence rail"
            value={rightW}
            onChange={setRightW}
            min={280}
            max={620}
          />
        )}
        <aside
          aria-label="Case intelligence"
          style={{ width: right ? rightW : 0 }}
          className={cn(
            "shrink-0 overflow-hidden border-l border-line-subtle bg-surface-1/85",
            "hidden lg:block",
            right ? "" : "border-l-0 transition-[width] duration-base ease-out",
          )}
        >
          {right && <IntelligenceRail />}
        </aside>
      </div>
    </div>
    </TraceProvider>
  );
}
