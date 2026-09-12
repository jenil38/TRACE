"use client";

import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useResource } from "@/hooks/use-resource";
import { formatMoney } from "@/lib/format";
import { SectionHeading, Panel } from "@/components/data/panel";
import { PageTransition } from "@/components/motion/primitives";
import { AppearanceSettings } from "@/components/settings/appearance";

export default function SettingsPage() {
  const { user, permissions, can } = useAuth();
  const health = useResource(
    () => (can("ops:read") ? api.health() : Promise.resolve(null)),
    [],
  );

  const thresholds = health.data?.thresholds;
  const THRESHOLDS: [string, string, string][] = [
    ["tau_auto", thresholds ? thresholds.tauAuto.toFixed(2) : "0.92",
     "Auto-accept an extraction without human confirmation"],
    ["tau_review", thresholds ? thresholds.tauReview.toFixed(2) : "0.70",
     "Below this, force human review of the case"],
    ["tau_retrieval", thresholds ? thresholds.tauRetrieval.toFixed(2) : "0.25",
     "Minimum relevance for a chunk to be citable"],
  ];

  if (!user) return null;

  return (
    <PageTransition className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-4 p-4 lg:p-6">
        <SectionHeading
          level={1}
          eyebrow="Account"
          title="Settings"
          description="Appearance, accessibility and the decision thresholds that govern escalation."
        />

        <AppearanceSettings />

        <Panel eyebrow="Identity" title="Principal">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {[
              ["Name", user.name],
              ["Role", user.role.replace("_", " ")],
              ["Authority limit", formatMoney(user.authorityLimit)],
              ["Email", user.email],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3">
                <dt className="text-xs text-ink-tertiary">{k}</dt>
                <dd className="font-mono text-xs text-ink">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-4 border-t border-line-subtle pt-3">
            <p className="label-micro mb-2">
              Effective permissions · {permissions.length}
            </p>
            <ul className="flex flex-wrap gap-1">
              {permissions.map((p) => (
                <li
                  key={p}
                  className="rounded-xs border border-line bg-surface-3 px-1.5 py-0.5 font-mono text-2xs text-ink-tertiary"
                >
                  {p}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-2xs leading-relaxed text-ink-tertiary">
              The token carries a flattened permission list so the UI can gate
              affordances without an extra round trip. It is a UX optimisation
              only - the server re-checks every permission on every request.
            </p>
          </div>
        </Panel>

        <Panel
          eyebrow="Governance"
          title="Decision thresholds"
          description="Organisation-level. Changing these is an ADMIN action and is audited."
          flush
        >
          <ul className="divide-y divide-line-subtle">
            {THRESHOLDS.map(([sym, val, desc]) => (
              <li
                key={sym}
                className="flex items-center gap-4 px-3.5 py-2.5"
              >
                <span className="w-24 shrink-0 font-mono text-xs text-accent">{sym}</span>
                <span className="w-12 shrink-0 font-mono text-sm tabular text-ink">
                  {val}
                </span>
                <span className="flex-1 text-xs text-ink-secondary">{desc}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </PageTransition>
  );
}
