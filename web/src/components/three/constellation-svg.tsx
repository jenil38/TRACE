import type { ConstellationLink, ConstellationNode } from "@/types";

const BAND_COLOR: Record<string, string> = {
  CRITICAL: "hsl(var(--status-critical))",
  HIGH: "hsl(var(--status-high))",
  ELEVATED: "hsl(var(--status-elevated))",
  GUARDED: "hsl(var(--status-guarded))",
  LOW: "hsl(var(--status-stable))",
};

/**
 * Static 2D projection of the constellation for the hero.
 *
 * Not a downgrade: it encodes the same two primary axes (age on X, risk on Y),
 * the same size channel (document count) and the same cross-case links. A
 * visitor with no WebGL sees the actual signal, not an empty box.
 */
export function ConstellationSvg({
  nodes,
  links,
}: {
  nodes: ConstellationNode[];
  links: ConstellationLink[];
}) {
  const W = 1000;
  const H = 560;
  const pad = 56;

  const maxAge = Math.max(...nodes.map((n) => n.ageDays), 1);
  const px = (n: ConstellationNode) =>
    pad + (Math.min(n.ageDays, maxAge) / maxAge) * (W - pad * 2);
  const py = (n: ConstellationNode) => H - pad - (n.riskScore / 100) * (H - pad * 2);

  const byId = new Map(nodes.map((n) => [n.id, n]));

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-full w-full"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label={`Portfolio of ${nodes.length} cases plotted by age and composite risk, with ${links.length} shared-entity links between them.`}
    >
      {/* risk band rules */}
      {[
        [85, "Critical"],
        [70, "High"],
        [55, "Elevated"],
        [30, "Guarded"],
      ].map(([score, label]) => {
        const y = H - pad - (Number(score) / 100) * (H - pad * 2);
        return (
          <g key={label as string}>
            <line
              x1={pad}
              x2={W - pad}
              y1={y}
              y2={y}
              stroke="hsl(var(--line-subtle))"
              strokeDasharray="3 6"
            />
            <text
              x={pad - 8}
              y={y + 3}
              textAnchor="end"
              fill="hsl(var(--text-tertiary))"
              fontSize="10"
              fontFamily="var(--font-mono)"
            >
              {score}
            </text>
          </g>
        );
      })}

      {links.map((l) => {
        const a = byId.get(l.from);
        const b = byId.get(l.to);
        if (!a || !b) return null;
        return (
          <line
            key={l.id}
            x1={px(a)}
            y1={py(a)}
            x2={px(b)}
            y2={py(b)}
            stroke="hsl(var(--accent))"
            strokeOpacity={0.35}
            strokeDasharray="4 5"
          />
        );
      })}

      {nodes.map((n) => {
        const r = 5 + Math.min(n.documents, 32) / 32 * 11;
        return (
          <g key={n.id}>
            {n.requiresReview && (
              <circle
                cx={px(n)}
                cy={py(n)}
                r={r + 6}
                fill="none"
                stroke={BAND_COLOR[n.riskBand]}
                strokeOpacity={0.45}
              />
            )}
            <circle
              cx={px(n)}
              cy={py(n)}
              r={r}
              fill={BAND_COLOR[n.riskBand]}
              fillOpacity={0.22}
              stroke={BAND_COLOR[n.riskBand]}
              strokeOpacity={0.85}
            />
          </g>
        );
      })}

      <text
        x={W - pad}
        y={H - pad + 22}
        textAnchor="end"
        fill="hsl(var(--text-tertiary))"
        fontSize="10"
        fontFamily="var(--font-mono)"
        letterSpacing="1.4"
      >
        AGE →
      </text>
      <text
        x={pad - 8}
        y={pad - 16}
        textAnchor="end"
        fill="hsl(var(--text-tertiary))"
        fontSize="10"
        fontFamily="var(--font-mono)"
        letterSpacing="1.4"
      >
        RISK ↑
      </text>
    </svg>
  );
}
