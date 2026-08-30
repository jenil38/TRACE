"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check, Info, Undo2, X } from "lucide-react";
import { DUR, EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * Custom toast rather than a library: the design system needs the same surface
 * and elevation vocabulary here as everywhere else, and toasts in this product
 * carry an Undo affordance, which most drop-ins do not model well.
 *
 * Usage rule (docs/16 §A3): toasts only for off-screen success, undoable
 * actions, and background jobs completing. Never for validation.
 */

type ToastTone = "info" | "success" | "warning";

interface Toast {
  id: number;
  title: string;
  description?: string;
  tone: ToastTone;
  undo?: () => void;
}

interface ToastContextValue {
  toast: (t: Omit<Toast, "id">) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

let nextId = 1;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);

  const dismiss = React.useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const toast = React.useCallback(
    (t: Omit<Toast, "id">) => {
      const id = nextId++;
      setToasts((prev) => [...prev.slice(-3), { ...t, id }]);
      setTimeout(() => dismiss(id), t.undo ? 8000 : 5000);
    },
    [dismiss],
  );

  const value = React.useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="region"
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 16, scale: 0.98 }}
              transition={{ duration: DUR.base, ease: EASE.out }}
              className="pointer-events-auto surface-e3 flex items-start gap-2.5 p-3"
            >
              <ToneIcon tone={t.tone} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{t.title}</p>
                {t.description && (
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                    {t.description}
                  </p>
                )}
                {t.undo && (
                  <button
                    type="button"
                    onClick={() => {
                      t.undo?.();
                      dismiss(t.id);
                    }}
                    className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent transition-colors hover:text-accent-hover"
                  >
                    <Undo2 className="size-3" />
                    Undo
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss notification"
                className="rounded-xs p-0.5 text-ink-tertiary transition-colors hover:text-ink"
              >
                <X className="size-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

function ToneIcon({ tone }: { tone: ToastTone }) {
  const cls = "mt-0.5 size-4 shrink-0";
  if (tone === "success")
    return <Check className={cn(cls, "text-status-stable")} aria-hidden />;
  if (tone === "warning")
    return <AlertTriangle className={cn(cls, "text-status-elevated")} aria-hidden />;
  return <Info className={cn(cls, "text-status-info")} aria-hidden />;
}
