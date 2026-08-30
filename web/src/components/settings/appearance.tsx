"use client";

import { useTheme } from "next-themes";
import { Panel } from "@/components/data/panel";
import { Switch } from "@/components/primitives/controls";
import { Button } from "@/components/primitives/button";
import { useCommandPalette } from "@/components/command/command-palette";
import { useDensity } from "@/app/providers";
import { useMounted, usePrefersReducedMotion } from "@/hooks";

export function AppearanceSettings() {
  const { theme, setTheme } = useTheme();
  const { density, setDensity } = useDensity();
  const reduced = usePrefersReducedMotion();
  const { openShortcuts } = useCommandPalette();
  const mounted = useMounted();

  return (
    <Panel
      eyebrow="Interface"
      title="Appearance & accessibility"
      description="Dark is the primary theme; light is re-derived rather than inverted."
    >
      <div className="space-y-3">
        <Toggle
          id="s-theme"
          label="Light theme"
          hint="Both themes meet AA contrast on every surface pair."
          checked={mounted ? theme === "light" : false}
          onChange={(v) => setTheme(v ? "light" : "dark")}
        />
        <Toggle
          id="s-density"
          label="Compact density"
          hint="Reduces row height from 44px to 32px. Unavailable on touch devices."
          checked={density === "compact"}
          onChange={(v) => setDensity(v ? "compact" : "default")}
        />

        <div className="flex items-start justify-between gap-4 border-t border-line-subtle pt-3">
          <div>
            <p className="text-sm text-ink">Reduced motion</p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-tertiary">
              Follows your system setting, currently{" "}
              <span className="font-mono text-ink-secondary">
                {reduced ? "reduce" : "no-preference"}
              </span>
              . Ambient animation, camera easing and parallax are removed when set
              to reduce — state changes still tint, they simply do not travel.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-line-subtle pt-3">
          <div>
            <p className="text-sm text-ink">Keyboard shortcuts</p>
            <p className="mt-0.5 text-xs text-ink-tertiary">
              Every primary action is reachable without a pointer.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={openShortcuts}>
            View reference
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Toggle({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm text-ink">
          {label}
        </label>
        <p className="mt-0.5 text-xs text-ink-tertiary">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
