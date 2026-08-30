"use client";

import * as React from "react";

/**
 * The Evidence Intelligence Field's state channel.
 *
 * The field is an ambient layer, not a view of the data. It must never read the
 * application's models directly — if it did, every schema change would drag the
 * renderer with it, and the field would break in ways that look like graphics
 * bugs. Instead the app *announces* what just happened through this store, and
 * the field decides what that looks like.
 *
 * Deliberately not React state: the renderer reads this from inside an rAF loop
 * sixty times a second, and routing that through React would re-render the tree
 * on every frame. Subscribers are only used by the handful of DOM components
 * that need to mirror the field's mood.
 */

export type FieldEvent =
  | { kind: "idle" }
  /** A document is moving through the pipeline. */
  | { kind: "processing"; progress: number }
  /** A retrieval ran. Origin is normalised viewport space, -1..1. */
  | { kind: "query"; origin?: [number, number] }
  /** Two pieces of evidence disagree. */
  | { kind: "conflict"; severity?: "LOW" | "MEDIUM" | "HIGH" }
  /** Something is under investigation; relationships brighten. */
  | { kind: "focus" }
  /** A decision was recorded. The field settles. */
  | { kind: "settled" };

export interface FieldState {
  /** 0..1 — overall energy. Drives drift speed and particle brightness. */
  energy: number;
  /** 0..1 — how visible relationship filaments are. */
  coherence: number;
  /** Set briefly when a retrieval runs; the renderer consumes and clears it. */
  pulse: { origin: [number, number]; at: number } | null;
  /** Set briefly on a contradiction. */
  conflict: { severity: number; at: number } | null;
  /** Dim the whole field — used by focus mode so the work reads louder. */
  dimmed: boolean;
  /** How many data-bearing 3D scenes are currently mounted. While this is
   *  above zero the field releases its WebGL context — see `acquireScene`. */
  scenes: number;
}

const INITIAL: FieldState = {
  energy: 0.35,
  coherence: 0.25,
  pulse: null,
  conflict: null,
  dimmed: false,
  scenes: 0,
};

let state: FieldState = { ...INITIAL };
const listeners = new Set<(s: FieldState) => void>();

function emit() {
  for (const l of listeners) l(state);
}

const SEVERITY: Record<string, number> = { LOW: 0.35, MEDIUM: 0.6, HIGH: 0.9 };

export const field = {
  get(): FieldState {
    return state;
  },

  subscribe(fn: (s: FieldState) => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  /** Announce something that happened. The field interprets it. */
  signal(event: FieldEvent) {
    switch (event.kind) {
      case "processing":
        state = { ...state, energy: 0.55 + event.progress * 0.25 };
        break;
      case "query":
        state = {
          ...state,
          energy: Math.min(1, state.energy + 0.2),
          pulse: { origin: event.origin ?? [0, 0], at: performance.now() },
        };
        break;
      case "conflict":
        state = {
          ...state,
          conflict: {
            severity: SEVERITY[event.severity ?? "MEDIUM"] ?? 0.6,
            at: performance.now(),
          },
        };
        break;
      case "focus":
        state = { ...state, coherence: 0.55 };
        break;
      case "settled":
        // A recorded decision calms the environment. This is the one place the
        // field says something the UI does not: the work is finished.
        state = { ...state, energy: 0.22, coherence: 0.15 };
        break;
      case "idle":
        state = { ...state, energy: INITIAL.energy, coherence: INITIAL.coherence };
        break;
    }
    emit();
  },

  /**
   * Claim the GPU for a data scene.
   *
   * Browsers cap simultaneous WebGL contexts and evict the oldest when the cap
   * is hit — which surfaces as a scene going silently blank, not as an error.
   * The constellation was losing its context to the full-bleed field for
   * exactly this reason.
   *
   * So the priority is explicit: a scene that *encodes data* outranks ambient
   * atmosphere. While any such scene is mounted the field drops to its CSS
   * floor, which is a complete visual fallback rather than a blank area.
   * Returns the release function.
   */
  acquireScene() {
    state = { ...state, scenes: state.scenes + 1 };
    emit();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      state = { ...state, scenes: Math.max(0, state.scenes - 1) };
      emit();
    };
  },

  setDimmed(dimmed: boolean) {
    if (state.dimmed === dimmed) return;
    state = { ...state, dimmed };
    emit();
  },

  /** Renderer-side: consume a one-shot so it fires exactly once. */
  takePulse() {
    const p = state.pulse;
    if (p) state = { ...state, pulse: null };
    return p;
  },

  takeConflict() {
    const c = state.conflict;
    if (c) state = { ...state, conflict: null };
    return c;
  },

  reset() {
    state = { ...INITIAL };
    emit();
  },
};

/** For the few DOM surfaces that mirror the field's mood. */
export function useFieldState(): FieldState {
  return React.useSyncExternalStore(
    field.subscribe,
    field.get,
    () => INITIAL, // server snapshot
  );
}
