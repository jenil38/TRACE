"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Draggable divider between workspace panes.
 *
 * Deliberately not a panel-layout library. The workspace has exactly two
 * resizable edges, both persisted, both clamped — a dependency for that would
 * be more configuration than implementation.
 *
 * Keyboard resizing is not a nicety here: a rail that can only be sized by
 * dragging is a rail a keyboard user cannot size at all. Arrow keys move it in
 * 16px steps, Home/End jump to the bounds.
 */
export function ResizeHandle({
  value,
  onChange,
  min,
  max,
  side,
  label,
  className,
}: {
  /** Current width in px. */
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  /** Which side of the layout this handle sits on — decides drag polarity. */
  side: "left" | "right";
  label: string;
  className?: string;
}) {
  const [dragging, setDragging] = React.useState(false);
  const start = React.useRef({ x: 0, value: 0 });

  const clamp = React.useCallback(
    (n: number) => Math.min(max, Math.max(min, n)),
    [min, max],
  );

  // Successive key presses inside one React tick all read the same `value`
  // prop, so holding an arrow key moved the rail by a single step instead of
  // accumulating. The ref carries the value we last asked for, which is what
  // the next press has to build on.
  const latest = React.useRef(value);
  React.useEffect(() => {
    latest.current = value;
  }, [value]);

  const commit = React.useCallback(
    (n: number) => {
      const next = clamp(n);
      latest.current = next;
      onChange(next);
    },
    [clamp, onChange],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, value };
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const delta = e.clientX - start.current.x;
    commit(start.current.value + (side === "left" ? delta : -delta));
  };

  const stop = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
    const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
    if (e.key === grow) commit(latest.current + step);
    else if (e.key === shrink) commit(latest.current - step);
    else if (e.key === "Home") commit(min);
    else if (e.key === "End") commit(max);
    else return;
    e.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-cursor="resize"
      data-cursor-native="true"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={onKeyDown}
      onDoubleClick={() => commit((min + max) / 2)}
      className={cn(
        "group relative z-20 hidden w-1 shrink-0 cursor-col-resize touch-none lg:block",
        "focus-visible:outline-none",
        className,
      )}
    >
      {/* The hit area is wider than the visible line: a 1px target is a 1px
          target regardless of how good the affordance looks. */}
      <span className="absolute inset-y-0 -left-1.5 -right-1.5" aria-hidden />
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-0 w-px transition-colors duration-fast",
          dragging
            ? "bg-accent"
            : "bg-line-subtle group-hover:bg-accent/60 group-focus-visible:bg-accent",
        )}
      />
    </div>
  );
}
