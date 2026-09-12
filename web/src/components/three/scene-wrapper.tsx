"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Box, Layers, MonitorOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/primitives/button";
import { Segmented } from "@/components/primitives/controls";
import { SkeletonScene } from "@/components/feedback/states";
import { use3DEnabled, useInView } from "@/hooks";

/** Camera prop shape, mirrored so this module never imports r3f types. */
type CameraProps = { position: [number, number, number]; fov?: number };

const CanvasHost = dynamic(() => import("./canvas-host"), {
  ssr: false,
  loading: () => <SkeletonScene />,
});

/**
 * The ONLY entry point for a 3D scene. Owns:
 *   capability probe · intersection gate · reduced-motion · DPR cap
 *   frameloop mode  · error boundary   · WebGL context loss · 2D fallback swap
 *
 * No scene is ever mounted directly, which is what guarantees the degradation
 * ladder in docs/15 §8 actually holds everywhere.
 */
export function SceneWrapper({
  children,
  fallback,
  className,
  camera = { position: [0, 14, 42], fov: 42 },
  ambient = true,
  legend,
  overlay,
  label,
  minHeight = "min-h-[22rem]",
  defaultView = "3d",
  hideToggle = false,
}: {
  children: React.ReactNode;
  /** Lossless 2D equivalent. Required - no information exists only in 3D. */
  fallback: React.ReactNode;
  className?: string;
  camera?: CameraProps;
  ambient?: boolean;
  legend?: React.ReactNode;
  overlay?: React.ReactNode;
  label: string;
  minHeight?: string;
  defaultView?: "3d" | "2d";
  /** For ambient/background scenes where a floating control would be noise. */
  hideToggle?: boolean;
}) {
  const caps = use3DEnabled();
  const { ref, inView } = useInView<HTMLDivElement>({ rootMargin: "240px" });
  const [view, setView] = React.useState<"3d" | "2d">(defaultView);
  const [contextLost, setContextLost] = React.useState(false);

  const canRender3D = caps.enabled && !contextLost;
  const showing3D = canRender3D && view === "3d";

  return (
    <div
      ref={ref}
      className={cn("relative flex w-full flex-col", minHeight, className)}
      style={{ minHeight: "18rem" }}
    >
      {/* Toggle is a real, visible control - not a hidden preference. */}
      <div className="absolute right-2.5 top-2.5 z-20 flex items-center gap-1.5">
        {overlay}
        {canRender3D && !hideToggle && (
          <Segmented
            label={`${label} view mode`}
            size="xs"
            value={view}
            onChange={setView}
            options={[
              { value: "3d", label: "Spatial", icon: <Box className="size-3" /> },
              { value: "2d", label: "List", icon: <Layers className="size-3" /> },
            ]}
          />
        )}
      </div>

      {showing3D ? (
        // R3F sizes its renderer by measuring this box when the canvas mounts.
        // It has to have a *definite* height at that moment: `h-full` inside an
        // auto-height flex parent resolves against nothing, and an absolutely
        // positioned fill measures zero if the canvas (dynamically imported)
        // mounts before layout settles. Either way R3F keeps its 300x150
        // default and the scene draws into a stamp. `flex-1` inside a wrapper
        // that carries the min-height gives it a real box in normal flow.
        <div className="relative h-full min-h-[18rem] flex-1 overflow-hidden rounded-md bg-surface-2">
          <div className="field-grid absolute inset-0 opacity-30" aria-hidden />
          {inView ? (
            <SceneErrorBoundary onError={() => setContextLost(true)}>
              <CanvasHost
                camera={camera}
                frameloop={ambient && caps.ambient ? "always" : "demand"}
                label={label}
                onContextLost={() => setContextLost(true)}
              >
                {children}
              </CanvasHost>
            </SceneErrorBoundary>
          ) : (
            <SkeletonScene />
          )}
          {legend && (
            <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10">
              {legend}
            </div>
          )}
        </div>
      ) : (
        <div className="flex h-full min-h-0 flex-1 flex-col">
          {contextLost && (
            <div className="mb-2 flex items-center justify-between gap-3 rounded-sm border border-line bg-surface-3 px-2.5 py-1.5">
              <span className="flex items-center gap-1.5 text-xs text-ink-secondary">
                <MonitorOff className="size-3.5 text-ink-tertiary" />
                Graphics context was lost - showing the list view.
              </span>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setContextLost(false);
                  setView("3d");
                }}
              >
                Retry
              </Button>
            </div>
          )}
          {fallback}
        </div>
      )}
    </div>
  );
}

class SceneErrorBoundary extends React.Component<
  { children: React.ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Compact legend chip used inside scenes. */
export function SceneLegend({
  items,
}: {
  items: { color: string; label: string }[];
}) {
  return (
    <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-line-subtle bg-base/70 px-2 py-1.5 backdrop-blur-sm">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span
            className="size-1.5 rounded-full"
            style={{ background: i.color }}
            aria-hidden
          />
          <span className="text-2xs text-ink-tertiary">{i.label}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Visually-hidden but focusable mirror of every node in a scene, so screen
 * readers get a complete ordered description and keyboard users can traverse it.
 */
export function A11yProxy({
  title,
  items,
  onFocusItem,
}: {
  title: string;
  items: { id: string; label: string; detail: string }[];
  onFocusItem?: (id: string) => void;
}) {
  return (
    <div className="sr-only">
      <h3>{title}</h3>
      <ul>
        {items.map((n) => (
          <li key={n.id}>
            <button type="button" onFocus={() => onFocusItem?.(n.id)}>
              {n.label} - {n.detail}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
