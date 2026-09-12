"use client";

import * as React from "react";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import type { ConstellationLink, ConstellationNode } from "@/types";
import {
  CameraRig,
  SceneField,
  SceneLights,
  useSceneTheme,
} from "@/components/three/primitives";
import { use3DEnabled } from "@/hooks";

/**
 * Case Intelligence Constellation.
 *   X = age since opened   Y = risk score   Z = aggregate AI confidence
 *   size = document count  colour = risk band  halo = requires review
 *   edges = shared entities between cases (the fraud-ring signal)
 *
 * Every axis encodes a variable - that is the entry price for 3D (docs/15 §1).
 */
export function CaseConstellationScene({
  nodes,
  links,
  selectedId,
  onSelect,
}: {
  nodes: ConstellationNode[];
  links: ConstellationLink[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const theme = useSceneTheme();
  const caps = use3DEnabled();
  const byId = React.useMemo(
    () => new Map(nodes.map((n) => [n.id, n])),
    [nodes],
  );
  const selected = selectedId ? byId.get(selectedId) : null;

  const bandColor = React.useCallback(
    (band: ConstellationNode["riskBand"]) =>
      ({
        CRITICAL: theme.critical,
        HIGH: theme.high,
        ELEVATED: theme.elevated,
        GUARDED: theme.guarded,
        LOW: theme.stable,
      })[band],
    [theme],
  );

  return (
    <>
      <SceneLights />
      <SceneField theme={theme} size={64} y={-16} />
      <CameraRig
        target={selected ? selected.position : null}
        distance={52}
        ambient={caps.ambient}
        autoRotate={!selectedId}
      />

      {/* axis reference - the scene is unreadable without labelled axes */}
      <AxisRule
        from={[-24, -16, 0]}
        to={[24, -16, 0]}
        color={theme.lineSubtle}
      />
      <AxisRule from={[-24, -16, 0]} to={[-24, 16, 0]} color={theme.lineSubtle} />

      {links.map((l) => {
        const a = byId.get(l.from);
        const b = byId.get(l.to);
        if (!a || !b) return null;
        const active =
          !selectedId || selectedId === l.from || selectedId === l.to;
        return (
          <ConstellationEdge
            key={l.id}
            from={a.position}
            to={b.position}
            color={theme.accent}
            active={active}
          />
        );
      })}

      <group onPointerMissed={() => onSelect(null)}>
        {nodes.map((n) => (
          <CaseNode
            key={n.id}
            node={n}
            color={bandColor(n.riskBand)}
            accent={theme.accent}
            selected={selectedId === n.id}
            dimmed={Boolean(selectedId) && selectedId !== n.id}
            onSelect={() => onSelect(n.id)}
          />
        ))}
      </group>
    </>
  );
}

function CaseNode({
  node,
  color,
  accent,
  selected,
  dimmed,
  onSelect,
}: {
  node: ConstellationNode;
  color: THREE.Color;
  accent: THREE.Color;
  selected: boolean;
  dimmed: boolean;
  onSelect: () => void;
}) {
  const [hovered, setHovered] = React.useState(false);
  const size = 0.5 + Math.min(node.documents, 32) / 32 * 1.5;

  return (
    <group position={node.position}>
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = "var(--cursor-pointer, pointer)";
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = "";
        }}
        scale={selected ? size * 1.35 : hovered ? size * 1.18 : size}
      >
        <icosahedronGeometry args={[1, 1]} />
        <meshStandardMaterial
          color={selected ? accent : color}
          roughness={0.45}
          metalness={0.15}
          transparent
          opacity={dimmed ? 0.2 : 0.95}
          emissive={selected ? accent : color}
          emissiveIntensity={selected ? 0.55 : hovered ? 0.3 : 0.12}
        />
      </mesh>

      {/* requires-review halo */}
      {node.requiresReview && !dimmed && (
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <ringGeometry args={[size * 1.6, size * 1.72, 32]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={0.55}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* drop line to the risk floor - makes the Y axis readable */}
      {!dimmed && (
        <Line
          points={[
            [0, 0, 0],
            [0, -16 - node.position[1], 0],
          ]}
          color={color}
          lineWidth={0.5}
          transparent
          opacity={selected ? 0.4 : 0.12}
        />
      )}
    </group>
  );
}

function ConstellationEdge({
  from,
  to,
  color,
  active,
}: {
  from: [number, number, number];
  to: [number, number, number];
  color: THREE.Color;
  active: boolean;
}) {
  const points = React.useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += a.distanceTo(b) * 0.18;
    return new THREE.QuadraticBezierCurve3(a, mid, b).getPoints(24);
  }, [from, to]);

  return (
    <Line
      points={points}
      color={color}
      lineWidth={1.1}
      transparent
      opacity={active ? 0.5 : 0.1}
      dashed
      dashSize={0.9}
      gapSize={0.7}
    />
  );
}

function AxisRule({
  from,
  to,
  color,
}: {
  from: [number, number, number];
  to: [number, number, number];
  color: THREE.Color;
}) {
  return <Line points={[from, to]} color={color} lineWidth={0.8} transparent opacity={0.5} />;
}
