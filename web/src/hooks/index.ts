"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/* ---------------------------------------------------------------- mounted -- */

export function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

/* --------------------------------------------------------------- debounce -- */

/** Trails a fast-changing value so a keystroke does not become a request. */
export function useDebounced<T>(value: T, delayMs = 250): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return settled;
}

/* ----------------------------------------------------------- media query -- */

export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

export const useIsDesktop = () => useMediaQuery("(min-width: 1280px)");
export const useIsTablet = () =>
  useMediaQuery("(min-width: 768px) and (max-width: 1279px)");
export const useIsMobile = () => useMediaQuery("(max-width: 767px)");
export const useIsTouch = () => useMediaQuery("(hover: none), (pointer: coarse)");
export const usePrefersReducedMotion = () =>
  useMediaQuery("(prefers-reduced-motion: reduce)");

/* ------------------------------------------------------------ persistence -- */

export function usePersistedState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(initial);
  const loaded = useRef(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) setValue(JSON.parse(raw) as T);
    } catch {
      /* private mode, cleared storage, blocked site data — fall back to initial */
    }
    loaded.current = true;
  }, [key]);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore quota / blocked storage */
    }
  }, [key, value]);

  return [value, setValue] as const;
}

/* --------------------------------------------------------------- hotkeys -- */

type HotkeyHandler = (e: KeyboardEvent) => void;

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.isContentEditable
  );
}

/**
 * Global shortcut binding. Suppressed while a text field has focus unless the
 * binding is explicitly modifier-based (Cmd+K must work from anywhere).
 */
export function useHotkey(
  combo: string,
  handler: HotkeyHandler,
  opts: { allowInInput?: boolean; enabled?: boolean } = {},
) {
  const { allowInInput = false, enabled = true } = opts;
  const saved = useRef(handler);
  saved.current = handler;

  useEffect(() => {
    if (!enabled) return;
    const parts = combo.toLowerCase().split("+");
    const key = parts[parts.length - 1];
    const needMod = parts.includes("mod");
    const needShift = parts.includes("shift");
    const needAlt = parts.includes("alt");

    const onKey = (e: KeyboardEvent) => {
      if (!allowInInput && isTypingTarget(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (needMod !== mod) return;
      if (needShift !== e.shiftKey) return;
      if (needAlt !== e.altKey) return;
      if (e.key.toLowerCase() !== key) return;
      e.preventDefault();
      saved.current(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [combo, allowInInput, enabled]);
}

/** Chord shortcut: `G` then `C`. 1.2s window, cancelled by any other key. */
export function useChord(
  lead: string,
  map: Record<string, () => void>,
  enabled = true,
) {
  useEffect(() => {
    if (!enabled) return;
    let armed = false;
    let timer: ReturnType<typeof setTimeout>;

    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (armed) {
        clearTimeout(timer);
        armed = false;
        const fn = map[k];
        if (fn) {
          e.preventDefault();
          fn();
        }
        return;
      }
      if (k === lead) {
        armed = true;
        timer = setTimeout(() => (armed = false), 1200);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [lead, map, enabled]);
}

/* ---------------------------------------------------------------- in view -- */

export function useInView<T extends HTMLElement>(
  options: IntersectionObserverInit = { rootMargin: "200px" },
) {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      options,
    );
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { ref, inView };
}

/* ---------------------------------------------------------- 3d capability -- */

/**
 * Single gate for every 3D surface: desktop/tablet + WebGL + motion allowed.
 * Mobile never mounts a canvas at all, so the three.js chunk is never fetched
 * on a phone.
 */
export function use3DEnabled() {
  const isMobile = useIsMobile();
  const reduced = usePrefersReducedMotion();
  const mounted = useMounted();
  const [webgl, setWebgl] = useState<boolean | null>(null);

  useEffect(() => {
    if (isMobile) return;
    try {
      const canvas = document.createElement("canvas");
      const gl =
        canvas.getContext("webgl2") ||
        canvas.getContext("webgl") ||
        canvas.getContext("experimental-webgl");
      setWebgl(Boolean(gl));
    } catch {
      setWebgl(false);
    }
  }, [isMobile]);

  return {
    ready: mounted,
    enabled: mounted && !isMobile && webgl === true,
    /* reduced motion keeps the scene but freezes ambient motion + camera easing */
    ambient: !reduced,
    reason: isMobile
      ? ("mobile" as const)
      : webgl === false
        ? ("no-webgl" as const)
        : null,
  };
}

/* ------------------------------------------------------------ copy helper -- */

export function useCopy(resetMs = 1600) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), resetMs);
      } catch {
        /* clipboard blocked — silently no-op rather than throwing at the user */
      }
    },
    [resetMs],
  );
  return { copied, copy };
}

/* ------------------------------------------------- simulated live pipeline -- */

/**
 * Phase 1 stand-in for the SSE stream. Advances a document through pipeline
 * stages so the processing visual is genuinely animated rather than a static
 * mock. Phase 2 deletes this and patches from real events.
 */
export function useSimulatedPipeline(
  initialStage: number,
  maxStage: number,
  intervalMs = 2600,
  enabled = true,
) {
  const [stage, setStage] = useState(initialStage);
  useEffect(() => {
    if (!enabled || stage >= maxStage) return;
    const t = setTimeout(() => setStage((s) => Math.min(s + 1, maxStage)), intervalMs);
    return () => clearTimeout(t);
  }, [stage, maxStage, intervalMs, enabled]);
  return stage;
}
