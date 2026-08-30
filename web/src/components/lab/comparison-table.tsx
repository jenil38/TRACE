"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Info, Minus } from "lucide-react";
import type { ExperimentComparisonDto } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/primitives/tooltip";
import { formatMetric } from "@/components/lab/metric-tile";

/**
 * Aligns two or more runs on the metrics they all measured.
 *
 * A metric missing from any run appears in the "not comparable" list rather
 * than in the table — comparing a measured 0.71 against an unmeasured blank
 * would invent a regression.
 */
export function ComparisonTable({ comparison }: { comparison: ExperimentComparisonDto }) {
  const { experiments, comparable, incomparable } = comparison;

  // Where the runs disagree on a metric's own parameter — Recall@8 against
  // Recall@3 — the shared row header is generalised to @K and the real
  // parameter is printed under the column it belongs to, so a value is never
  // shown beneath a heading it was not measured at.
  const perRunLabels = React.useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of comparable) {
      if (!row.labels) continue;
      for (const [id, label] of Object.entries(row.labels)) {
        map.set(id, [...(map.get(id) ?? []), label]);
      }
    }
    return map;
  }, [comparable]);

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse text-sm">
          <caption className="sr-only">
            Metric values for each experiment configuration
          </caption>
          <thead>
            <tr className="border-b border-line">
              <th
                scope="col"
                className="label-micro py-2 pr-3 text-left font-normal"
              >
                Metric
              </th>
              {experiments.map((e) => (
                <th
                  key={e.id}
                  scope="col"
                  className="py-2 pl-3 text-right align-bottom"
                >
                  <span className="block truncate text-xs font-medium text-ink">
                    {e.name}
                  </span>
                  <span className="block font-mono text-2xs font-normal text-ink-tertiary">
                    {configSummary(e.config)}
                  </span>
                  {perRunLabels.has(e.id) && (
                    <span className="mt-0.5 block font-mono text-2xs font-normal text-status-elevated">
                      {perRunLabels.get(e.id)!.join(" · ")}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {comparable.map((row) => {
              const values = experiments.map((e) => row.values[e.id]);
              const numeric = values.filter((v): v is number => v !== null);
              const best = numeric.length
                ? row.higherIsBetter
                  ? Math.max(...numeric)
                  : Math.min(...numeric)
                : null;
              const worst = numeric.length
                ? row.higherIsBetter
                  ? Math.min(...numeric)
                  : Math.max(...numeric)
                : null;
              const flat = best === worst;

              return (
                <tr
                  key={row.key}
                  className="border-b border-line-subtle last:border-b-0"
                >
                  <th
                    scope="row"
                    className="py-2 pr-3 text-left text-xs font-normal text-ink-secondary"
                  >
                    <span className="flex items-center gap-1.5">
                      {row.label}
                      <Tooltip
                        content={
                          row.higherIsBetter ? "Higher is better" : "Lower is better"
                        }
                      >
                        {row.higherIsBetter ? (
                          <ArrowUp className="size-3 text-ink-tertiary" />
                        ) : (
                          <ArrowDown className="size-3 text-ink-tertiary" />
                        )}
                      </Tooltip>
                    </span>
                  </th>
                  {experiments.map((e) => {
                    const v = row.values[e.id];
                    const isBest = !flat && v !== null && v === best;
                    const isWorst = !flat && v !== null && v === worst;
                    return (
                      <td
                        key={e.id}
                        className={cn(
                          "py-2 pl-3 text-right font-mono text-xs tabular",
                          isBest && "text-status-stable",
                          isWorst && "text-status-elevated",
                          !isBest && !isWorst && "text-ink",
                        )}
                      >
                        {v === null ? (
                          <Minus className="ml-auto size-3 text-ink-disabled" />
                        ) : (
                          formatMetric(v, row.unit)
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {comparable.length === 0 && (
        <p className="rounded-sm border border-dashed border-line px-3 py-3 text-xs text-ink-tertiary">
          These runs share no metric that was available in all of them, so there is
          nothing to compare. Grade them against the same evaluation set first.
        </p>
      )}

      {incomparable.length > 0 && (
        <div className="rounded-sm border border-line-subtle bg-surface-2 px-3 py-2.5">
          <p className="flex items-center gap-1.5 text-xs font-medium text-ink">
            <Info className="size-3.5 text-ink-tertiary" />
            Not comparable · {incomparable.length}
          </p>
          <p className="mt-1 text-2xs leading-relaxed text-ink-tertiary">
            Measured in some runs but not all. Reading a blank as zero would show a
            regression that did not happen.
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1">
            {incomparable.map((k) => (
              <li
                key={k}
                className="rounded-xs border border-line bg-surface-3 px-1.5 font-mono text-2xs text-ink-tertiary"
              >
                {k}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function configSummary(config: Record<string, unknown>): string {
  const parts: string[] = [];
  if (config.retrievalMode) parts.push(String(config.retrievalMode));
  if (config.topK !== undefined) parts.push(`k=${config.topK}`);
  if (config.rerank !== undefined) parts.push(config.rerank ? "rerank" : "no rerank");
  if (config.chunkStrategy) parts.push(String(config.chunkStrategy));
  return parts.join(" · ") || "defaults";
}
