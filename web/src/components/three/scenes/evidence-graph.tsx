"use client";

import * as React from "react";
import type { CaseGraph } from "@/types";
import {
  CameraRig,
  GraphEdge,
  GraphNode,
  SceneField,
  SceneLights,
  useSceneTheme,
} from "@/components/three/primitives";
import { use3DEnabled } from "@/hooks";

/**
 * Evidence graph for one case. Layout is seeded from the case id, so the same
 * case always lays out identically and the analyst's spatial memory survives
 * between sessions.
 */
export function EvidenceGraphScene({
  graph,
  selectedId,
  onSelect,
  focusKinds,
}: {
  graph: CaseGraph;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  focusKinds: Set<string>;
}) {
  const theme = useSceneTheme();
  const caps = use3DEnabled();

  const byId = React.useMemo(
    () => new Map(graph.nodes.map((n) => [n.id, n])),
    [graph.nodes],
  );

  /** Neighbourhood of the selection — everything else recedes. */
  const neighbours = React.useMemo(() => {
    if (!selectedId) return null;
    const set = new Set<string>([selectedId]);
    for (const e of graph.edges) {
      if (e.from === selectedId) set.add(e.to);
      if (e.to === selectedId) set.add(e.from);
    }
    return set;
  }, [selectedId, graph.edges]);

  const visible = React.useCallback(
    (kind: string) => focusKinds.size === 0 || focusKinds.has(kind),
    [focusKinds],
  );

  const selected = selectedId ? byId.get(selectedId) : null;

  return (
    <>
      <SceneLights />
      <SceneField theme={theme} size={72} y={-20} />
      <CameraRig
        target={selected ? selected.position : null}
        distance={44}
        ambient={caps.ambient}
        autoRotate={!selectedId}
      />

      {graph.edges.map((e) => {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b) return null;
        if (!visible(a.kind) || !visible(b.kind)) return null;
        const inNeighbourhood =
          !neighbours || (neighbours.has(e.from) && neighbours.has(e.to));
        return (
          <GraphEdge
            key={e.id}
            from={a.position}
            to={b.position}
            kind={e.kind}
            strength={e.strength}
            active={Boolean(neighbours) && inNeighbourhood}
            dimmed={Boolean(neighbours) && !inNeighbourhood}
            theme={theme}
          />
        );
      })}

      <group onPointerMissed={() => onSelect(null)}>
        {graph.nodes.map((n) => {
          if (!visible(n.kind)) return null;
          return (
            <GraphNode
              key={n.id}
              position={n.position}
              kind={n.kind}
              weight={n.weight}
              status={n.status}
              label={n.label}
              theme={theme}
              selected={selectedId === n.id}
              dimmed={neighbours !== null && !neighbours.has(n.id)}
              showLabel={n.kind === "contradiction"}
              onSelect={() => onSelect(n.id)}
            />
          );
        })}
      </group>
    </>
  );
}
