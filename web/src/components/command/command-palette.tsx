"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  ArrowRight,
  Boxes,
  FileSearch,
  FolderPlus,
  Gauge,
  Keyboard,
  LayoutGrid,
  Moon,
  ScrollText,
  ShieldCheck,
  Sun,
  Upload,
} from "lucide-react";
import { useTheme } from "next-themes";
import { api } from "@/lib/api";
import { useResource } from "@/hooks/use-resource";
import { DUR, EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Kbd } from "@/components/primitives/controls";
import { RiskPill } from "@/components/state/indicators";
import { useHotkey } from "@/hooks";

interface CommandContextValue {
  open: boolean;
  setOpen: (v: boolean) => void;
  openShortcuts: () => void;
}

const CommandContext = React.createContext<CommandContextValue | null>(null);

export function useCommandPalette() {
  const ctx = React.useContext(CommandContext);
  if (!ctx) throw new Error("useCommandPalette must be used inside <CommandProvider>");
  return ctx;
}

export function CommandProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);

  useHotkey("mod+k", () => setOpen((o) => !o), { allowInInput: true });
  useHotkey("shift+/", () => setShortcutsOpen(true));

  const value = React.useMemo(
    () => ({ open, setOpen, openShortcuts: () => setShortcutsOpen(true) }),
    [open],
  );

  return (
    <CommandContext.Provider value={value}>
      {children}
      <CommandPalette open={open} setOpen={setOpen} />
      <ShortcutSheet open={shortcutsOpen} setOpen={setShortcutsOpen} />
    </CommandContext.Provider>
  );
}

function CommandPalette({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  // Only fetched while the palette is open — it is a search surface, not a
  // background subscription.
  const cases = useResource(() => api.listCases(), [open], { enabled: open });

  const go = React.useCallback(
    (href: string) => {
      setOpen(false);
      router.push(href);
    },
    [router, setOpen],
  );

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-[2px]"
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content asChild forceMount aria-describedby={undefined}>
              <motion.div
                initial={{ opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.985 }}
                transition={{ duration: DUR.base, ease: EASE.out }}
                className="fixed left-1/2 top-[18vh] z-[71] w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 surface-e4 overflow-hidden p-0"
              >
                <DialogPrimitive.Title className="sr-only">
                  Command palette
                </DialogPrimitive.Title>
                <Command
                  loop
                  className="[&_[cmdk-group-heading]]:label-micro [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3"
                >
                  <div className="flex items-center gap-2 border-b border-line-subtle px-3">
                    <FileSearch className="size-4 shrink-0 text-ink-tertiary" />
                    <Command.Input
                      autoFocus
                      placeholder="Search cases, run a command…"
                      className="h-11 w-full bg-transparent text-base text-ink outline-none placeholder:text-ink-tertiary"
                    />
                    <Kbd>esc</Kbd>
                  </div>

                  <Command.List className="max-h-[22rem] overflow-y-auto p-1 pb-2">
                    <Command.Empty className="px-3 py-8 text-center text-sm text-ink-tertiary">
                      No commands or cases match that.
                    </Command.Empty>

                    <Command.Group heading="Actions">
                      <Item
                        icon={<FolderPlus />}
                        label="Create case"
                        hint="New investigation"
                        shortcut="C"
                        onSelect={() => go("/cases")}
                      />
                      <Item
                        icon={<Upload />}
                        label="Upload evidence"
                        hint="Add documents to the open case"
                        shortcut="U"
                        onSelect={() => go("/cases/CLM-2024-88431/documents")}
                      />
                      <Item
                        icon={<Keyboard />}
                        label="Keyboard shortcuts"
                        shortcut="?"
                        onSelect={() => setOpen(false)}
                      />
                      <Item
                        icon={theme === "light" ? <Moon /> : <Sun />}
                        label={theme === "light" ? "Switch to dark" : "Switch to light"}
                        onSelect={() => {
                          setTheme(theme === "light" ? "dark" : "light");
                          setOpen(false);
                        }}
                      />
                    </Command.Group>

                    <Command.Group heading="Navigate">
                      <Item
                        icon={<LayoutGrid />}
                        label="Command Center"
                        shortcut="G C"
                        onSelect={() => go("/command-center")}
                      />
                      <Item
                        icon={<Boxes />}
                        label="All cases"
                        onSelect={() => go("/cases")}
                      />
                      <Item
                        icon={<ShieldCheck />}
                        label="Review queue"
                        shortcut="G R"
                        onSelect={() => go("/review")}
                      />
                      <Item
                        icon={<Activity />}
                        label="System health"
                        shortcut="G H"
                        onSelect={() => go("/health")}
                      />
                      <Item
                        icon={<Gauge />}
                        label="Settings"
                        onSelect={() => go("/settings")}
                      />
                    </Command.Group>

                    <Command.Group heading="Cases">
                      {(cases.data ?? []).slice(0, 8).map((c) => (
                        <Command.Item
                          key={c.id}
                          value={`${c.caseNumber} ${c.title}`}
                          onSelect={() => go(`/cases/${c.id}`)}
                          className={itemClass}
                        >
                          <ScrollText className="size-4 shrink-0 text-ink-tertiary" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-ink">
                              {c.title}
                            </span>
                            <span className="block font-mono text-2xs text-ink-tertiary">
                              {c.caseNumber}
                            </span>
                          </span>
                          {c.riskBand && c.riskScore !== null && (
                            <RiskPill band={c.riskBand} score={c.riskScore} size="xs" />
                          )}
                          <ArrowRight className="size-3.5 shrink-0 text-ink-tertiary opacity-0 transition-opacity group-data-[selected=true]:opacity-100" />
                        </Command.Item>
                      ))}
                    </Command.Group>
                  </Command.List>
                </Command>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}

const itemClass = cn(
  "group flex cursor-pointer items-center gap-2.5 rounded-sm px-2.5 py-2",
  "text-sm text-ink-secondary",
  "data-[selected=true]:bg-surface-3 data-[selected=true]:text-ink",
  "transition-colors duration-fast",
);

function Item({
  icon,
  label,
  hint,
  shortcut,
  onSelect,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  shortcut?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item value={label} onSelect={onSelect} className={itemClass}>
      <span className="shrink-0 text-ink-tertiary [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-2xs text-ink-tertiary">{hint}</span>}
      {shortcut && (
        <span className="flex shrink-0 gap-1">
          {shortcut.split(" ").map((k) => (
            <Kbd key={k}>{k}</Kbd>
          ))}
        </span>
      )}
    </Command.Item>
  );
}

/* ------------------------------------------------------------- shortcuts -- */

const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: "Global",
    items: [
      ["⌘ K", "Command palette"],
      ["/", "Focus search"],
      ["G then C", "Command Center"],
      ["G then R", "Review queue"],
      ["G then H", "System health"],
      ["?", "This reference"],
      ["Esc", "Close overlay / clear selection"],
    ],
  },
  {
    group: "Case workspace",
    items: [
      ["[", "Toggle evidence rail"],
      ["]", "Toggle intelligence rail"],
      ["1 – 6", "Switch centre tab"],
      ["J / K", "Next / previous item"],
      ["A", "Accept focused finding"],
      ["X", "Reject focused finding"],
      ["C", "Open first citation"],
      ["N", "New note"],
      ["U", "Upload evidence"],
    ],
  },
  {
    group: "Spatial views",
    items: [
      ["Drag", "Orbit"],
      ["Scroll", "Dolly (canvas must be focused)"],
      ["E", "Expand node neighbours"],
      ["F", "Focus camera on selection"],
      ["R", "Reset view"],
    ],
  },
];

function ShortcutSheet({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-[71] w-[min(44rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 surface-e4 p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]">
          <DialogPrimitive.Title className="text-md font-medium text-ink">
            Keyboard shortcuts
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-1 text-sm text-ink-secondary">
            Every primary action in the product is reachable without a pointer.
          </DialogPrimitive.Description>
          <div className="mt-5 grid gap-6 sm:grid-cols-3">
            {SHORTCUTS.map((g) => (
              <div key={g.group}>
                <h3 className="label-micro mb-2">{g.group}</h3>
                <dl className="space-y-1.5">
                  {g.items.map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-3">
                      <dt className="truncate text-xs text-ink-secondary">{v}</dt>
                      <dd className="shrink-0">
                        <Kbd>{k}</Kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
