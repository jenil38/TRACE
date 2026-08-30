"use client";

import * as React from "react";
import { Html, Line, OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { GraphEdgeKind, GraphNodeKind } from "@/types";

/* ------------------------------------------------------------ scene theme -- */

/** Reads design tokens out of CSS and hands them to three as colours, so the
 *  3D layer stays inside the same palette as everything else. */
export function useSceneTheme() {
  const [theme, setTheme] = React.useState(() => readTheme());
  React.useEffect(() => {
    const obs = new MutationObserver(() => setTheme(readTheme()));
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => obs.disconnect();
  }, []);
  return theme;
}

function readTheme() {
  if (typeof window === "undefined") return DEFAULT_THEME;
  const s = getComputedStyle(document.documentElement);
  const c = (name: string, fallback: string) => {
    const raw = s.getPropertyValue(name).trim();
    return raw ? new THREE.Color(`hsl(${raw.replace(/ /g, ", ")})`) : new THREE.Color(fallback);
  };
  return {
    bg: c("--bg-base", "#0b0d10"),
    accent: c("--accent", "#4fd1b5"),
    line: c("--line", "#2b3037"),
    lineSubtle: c("--line-subtle", "#22262c"),
    ink: c("--text-primary", "#eef0f3"),
    inkTertiary: c("--text-tertiary", "#767c86"),
    critical: c("--status-critical", "#e5484d"),
    high: c("--status-high", "#f0733c"),
    elevated: c("--status-elevated", "#f0b429"),
    guarded: c("--status-guarded", "#d4b13f"),
    stable: c("--status-stable", "#48b06c"),
    info: c("--status-info", "#5b9bd5"),
  };
}

const DEFAULT_THEME = {
  bg: new THREE.Color("#0b0d10"),
  accent: new THREE.Color("#4fd1b5"),
  line: new THREE.Color("#2b3037"),
  lineSubtle: new THREE.Color("#22262c"),
  ink: new THREE.Color("#eef0f3"),
  inkTertiary: new THREE.Color("#767c86"),
  critical: new THREE.Color("#e5484d"),
  high: new THREE.Color("#f0733c"),
  elevated: new THREE.Color("#f0b429"),
  guarded: new THREE.Color("#d4b13f"),
  stable: new THREE.Color("#48b06c"),
  info: new THREE.Color("#5b9bd5"),
};

export type SceneTheme = typeof DEFAULT_THEME;

/* ------------------------------------------------------------- camera rig -- */

/**
 * Constrained orbit + declarative focus. The polar/azimuth clamps are the fix
 * for the classic failure of 3D data views: the user can look *around* the
 * data but never underneath it or upside-down.
 */
export function CameraRig({
  target,
  distance = 46,
  ambient = true,
  autoRotate = false,
  enabled = true,
}: {
  target?: [number, number, number] | null;
  distance?: number;
  ambient?: boolean;
  autoRotate?: boolean;
  enabled?: boolean;
}) {
  const controls = React.useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const { camera, invalidate } = useThree();
  const goal = React.useRef<THREE.Vector3 | null>(null);
  const lookAt = React.useRef(new THREE.Vector3());

  React.useEffect(() => {
    if (!target) {
      goal.current = null;
      return;
    }
    const t = new THREE.Vector3(...target);
    const dir = new THREE.Vector3()
      .subVectors(camera.position, t)
      .normalize()
      .multiplyScalar(distance * 0.45);
    goal.current = t.clone().add(dir);
    lookAt.current.copy(t);
    if (!ambient) {
      // reduced motion: cut, do not ease
      camera.position.copy(goal.current);
      controls.current?.target.copy(t);
      controls.current?.update();
      goal.current = null;
      invalidate();
    }
  }, [target, distance, camera, ambient, invalidate]);

  useFrame(() => {
    if (!goal.current || !controls.current) return;
    camera.position.lerp(goal.current, 0.08);
    controls.current.target.lerp(lookAt.current, 0.08);
    controls.current.update();
    if (camera.position.distanceTo(goal.current) < 0.35) goal.current = null;
    invalidate();
  });

  return (
    <OrbitControls
      ref={controls}
      enabled={enabled}
      enablePan={false}
      enableDamping
      dampingFactor={0.08}
      rotateSpeed={0.55}
      zoomSpeed={0.6}
      minDistance={distance * 0.35}
      maxDistance={distance * 1.9}
      minPolarAngle={Math.PI * 0.16}
      maxPolarAngle={Math.PI * 0.46}
      autoRotate={autoRotate && ambient}
      autoRotateSpeed={0.28}
    />
  );
}

/* ------------------------------------------------------------ scene lights -- */

export function SceneLights() {
  return (
    <>
      <hemisphereLight intensity={0.55} groundColor="#0a0c0f" />
      <directionalLight position={[14, 22, 12]} intensity={0.9} />
    </>
  );
}

/** Reference plane + fog. Fog does the depth work shadows do in 2D. */
export function SceneField({
  theme,
  size = 120,
  y = -16,
}: {
  theme: SceneTheme;
  size?: number;
  y?: number;
}) {
  return (
    <>
      <fog attach="fog" args={[`#${theme.bg.getHexString()}`, 60, 190]} />
      <gridHelper
        args={[size, 24, theme.line, theme.lineSubtle]}
        position={[0, y, 0]}
      />
    </>
  );
}

/* ------------------------------------------------------------- graph node -- */

const KIND_SHAPE: Record<GraphNodeKind, "sphere" | "box" | "octa" | "tetra" | "torus"> =
  {
    document: "box",
    entity: "sphere",
    finding: "octa",
    policy: "tetra",
    contradiction: "torus",
  };

export function GraphNode({
  position,
  kind,
  weight,
  status = "ok",
  selected,
  dimmed,
  onSelect,
  onHover,
  label,
  theme,
  showLabel,
}: {
  position: [number, number, number];
  kind: GraphNodeKind;
  weight: number;
  status?: "ok" | "warn" | "critical" | "processing";
  selected?: boolean;
  dimmed?: boolean;
  onSelect?: () => void;
  onHover?: (hovered: boolean) => void;
  label: string;
  theme: SceneTheme;
  showLabel?: boolean;
}) {
  const mesh = React.useRef<THREE.Mesh>(null);
  const [hovered, setHovered] = React.useState(false);
  const scale = 0.55 + weight * 1.15;

  const color = React.useMemo(() => {
    if (selected) return theme.accent;
    if (status === "critical") return theme.critical;
    if (status === "warn") return theme.elevated;
    if (status === "processing") return theme.info;
    return kind === "document" ? theme.ink : theme.inkTertiary;
  }, [selected, status, kind, theme]);

  useFrame((state) => {
    if (!mesh.current) return;
    const t = selected ? 1.28 : hovered ? 1.14 : 1;
    mesh.current.scale.lerp(new THREE.Vector3(t, t, t).multiplyScalar(scale), 0.16);
    if (status === "processing") {
      mesh.current.rotation.y = state.clock.elapsedTime * 0.6;
    }
  });

  const geometry = React.useMemo(() => {
    switch (KIND_SHAPE[kind]) {
      case "box":
        return <boxGeometry args={[1, 1.25, 0.16]} />;
      case "octa":
        return <octahedronGeometry args={[0.72, 0]} />;
      case "tetra":
        return <tetrahedronGeometry args={[0.85, 0]} />;
      case "torus":
        return <torusGeometry args={[0.62, 0.2, 8, 20]} />;
      default:
        return <sphereGeometry args={[0.62, 20, 16]} />;
    }
  }, [kind]);

  return (
    <group position={position}>
      <mesh
        ref={mesh}
        onClick={(e) => {
          e.stopPropagation();
          onSelect?.();
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          onHover?.(true);
        }}
        onPointerOut={() => {
          setHovered(false);
          onHover?.(false);
        }}
      >
        {geometry}
        <meshStandardMaterial
          color={color}
          roughness={0.55}
          metalness={0.1}
          transparent
          opacity={dimmed ? 0.16 : selected ? 1 : 0.88}
          emissive={selected ? theme.accent : color}
          emissiveIntensity={selected ? 0.4 : hovered ? 0.18 : 0.05}
        />
      </mesh>

      {(showLabel || hovered || selected) && !dimmed && (
        <Html
          center
          distanceFactor={26}
          position={[0, scale + 0.9, 0]}
          zIndexRange={[20, 0]}
          style={{ pointerEvents: "none" }}
        >
          <span className="whitespace-nowrap rounded-xs border border-line-subtle bg-base/90 px-1.5 py-0.5 font-mono text-[9px] text-ink backdrop-blur-sm">
            {label.length > 34 ? `${label.slice(0, 32)}…` : label}
          </span>
        </Html>
      )}
    </group>
  );
}

/* ------------------------------------------------------------- graph edge -- */

const EDGE_STYLE: Record<GraphEdgeKind, { dashed: boolean }> = {
  "extracted-from": { dashed: false },
  mentions: { dashed: true },
  cites: { dashed: false },
  contradicts: { dashed: false },
  "governed-by": { dashed: true },
};

export function GraphEdge({
  from,
  to,
  kind,
  strength,
  active,
  dimmed,
  theme,
}: {
  from: [number, number, number];
  to: [number, number, number];
  kind: GraphEdgeKind;
  strength: number;
  active?: boolean;
  dimmed?: boolean;
  theme: SceneTheme;
}) {
  const points = React.useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += a.distanceTo(b) * 0.12;
    return new THREE.QuadraticBezierCurve3(a, mid, b).getPoints(18);
  }, [from, to]);

  const color =
    kind === "contradicts"
      ? theme.critical
      : active
        ? theme.accent
        : theme.line;

  return (
    <Line
      points={points}
      color={color}
      lineWidth={kind === "contradicts" ? 1.6 : 0.6 + strength * 1.1}
      transparent
      opacity={dimmed ? 0.05 : active ? 0.75 : 0.28}
      dashed={EDGE_STYLE[kind].dashed}
      dashSize={0.8}
      gapSize={0.6}
    />
  );
}

/* --------------------------------------------------------- document layer -- */

/** A page or a processing layer as a thin plane. Used by the document stack. */
export function DocumentLayer({
  index,
  total,
  label,
  active,
  status = "ok",
  theme,
  onSelect,
}: {
  index: number;
  total: number;
  label: string;
  active?: boolean;
  status?: "ok" | "warn" | "critical" | "processing";
  theme: SceneTheme;
  onSelect?: () => void;
}) {
  const ref = React.useRef<THREE.Group>(null);
  const [hovered, setHovered] = React.useState(false);
  const baseY = (index - (total - 1) / 2) * 1.9;

  useFrame(() => {
    if (!ref.current) return;
    const targetY = baseY + (active ? 1.2 : hovered ? 0.5 : 0);
    ref.current.position.y += (targetY - ref.current.position.y) * 0.14;
    const targetX = active ? 1.6 : 0;
    ref.current.position.x += (targetX - ref.current.position.x) * 0.14;
  });

  const color =
    status === "critical"
      ? theme.critical
      : status === "processing"
        ? theme.info
        : active
          ? theme.accent
          : theme.line;

  return (
    <group
      ref={ref}
      position={[0, baseY, 0]}
      rotation={[-Math.PI / 2.6, 0, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect?.();
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
    >
      <mesh>
        <boxGeometry args={[10, 13, 0.14]} />
        <meshStandardMaterial
          color={theme.bg}
          roughness={0.85}
          transparent
          opacity={0.92}
        />
      </mesh>
      <lineSegments>
        <edgesGeometry args={[new THREE.BoxGeometry(10, 13, 0.14)]} />
        <lineBasicMaterial
          color={color}
          transparent
          opacity={active || hovered ? 0.9 : 0.4}
        />
      </lineSegments>
      {(hovered || active) && (
        <Html
          center
          distanceFactor={30}
          position={[0, 0, 1.2]}
          style={{ pointerEvents: "none" }}
        >
          <span className="whitespace-nowrap rounded-xs border border-line-subtle bg-base/90 px-1.5 py-0.5 font-mono text-[9px] text-ink">
            {label}
          </span>
        </Html>
      )}
    </group>
  );
}

/* -------------------------------------------------------- processing node -- */

export function ProcessingNode({
  position,
  state,
  label,
  theme,
}: {
  position: [number, number, number];
  state: "idle" | "active" | "complete" | "failed";
  label: string;
  theme: SceneTheme;
}) {
  const ref = React.useRef<THREE.Mesh>(null);
  useFrame((s) => {
    if (!ref.current || state !== "active") return;
    const p = 1 + Math.sin(s.clock.elapsedTime * 2.4) * 0.12;
    ref.current.scale.setScalar(p);
  });

  const color =
    state === "failed"
      ? theme.critical
      : state === "complete"
        ? theme.accent
        : state === "active"
          ? theme.info
          : theme.line;

  return (
    <group position={position}>
      <mesh ref={ref}>
        <cylinderGeometry args={[0.7, 0.7, 0.24, 6]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={state === "idle" ? 0.02 : 0.35}
          roughness={0.5}
        />
      </mesh>
      <Html center distanceFactor={30} position={[0, -1.6, 0]} style={{ pointerEvents: "none" }}>
        <span className="whitespace-nowrap font-mono text-[8px] uppercase tracking-[0.1em] text-ink-tertiary">
          {label}
        </span>
      </Html>
    </group>
  );
}

/* -------------------------------------------------------------- risk field -- */

/** A displaced plane whose height field is the four risk components. */
export function RiskField({
  components,
  theme,
  ambient = true,
}: {
  components: { evidenceIntegrity: number; behavioural: number; financial: number; policyAlignment: number };
  theme: SceneTheme;
  ambient?: boolean;
}) {
  const mesh = React.useRef<THREE.Mesh>(null);
  const SEG = 44;
  const SIZE = 30;

  const peaks = React.useMemo(
    () => [
      { x: -7, z: -7, h: components.evidenceIntegrity / 100 },
      { x: 7, z: -7, h: components.behavioural / 100 },
      { x: -7, z: 7, h: components.financial / 100 },
      { x: 7, z: 7, h: components.policyAlignment / 100 },
    ],
    [components],
  );

  const geometry = React.useMemo(() => {
    const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      let h = 0;
      for (const p of peaks) {
        const d = Math.hypot(x - p.x, y - p.z);
        h += p.h * 8 * Math.exp(-(d * d) / 40);
      }
      pos.setZ(i, h);
    }
    g.computeVertexNormals();
    return g;
  }, [peaks]);

  useFrame((s) => {
    if (!mesh.current || !ambient) return;
    mesh.current.rotation.z = Math.sin(s.clock.elapsedTime * 0.12) * 0.06;
  });

  const composite =
    components.evidenceIntegrity * 0.3 +
    components.behavioural * 0.25 +
    components.financial * 0.25 +
    components.policyAlignment * 0.2;

  const color =
    composite >= 85
      ? theme.critical
      : composite >= 70
        ? theme.high
        : composite >= 55
          ? theme.elevated
          : composite >= 30
            ? theme.guarded
            : theme.stable;

  return (
    <mesh ref={mesh} geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} position={[0, -4, 0]}>
      <meshStandardMaterial
        color={color}
        wireframe
        transparent
        opacity={0.55}
        emissive={color}
        emissiveIntensity={0.22}
      />
    </mesh>
  );
}

/* ---------------------------------------------------------- retrieval point */

export function RetrievalPoints({
  chunks,
  theme,
  onSelect,
  selectedId,
}: {
  chunks: { id: string; projection: [number, number, number]; relevance: number; retrieved: boolean; tokens: number }[];
  theme: SceneTheme;
  onSelect?: (id: string) => void;
  selectedId?: string | null;
}) {
  return (
    <group>
      {chunks.map((c) => (
        <mesh
          key={c.id}
          position={c.projection}
          scale={
            c.retrieved
              ? 0.34 + (c.tokens / 400) * 0.5
              : 0.16
          }
          onClick={(e) => {
            if (!c.retrieved) return;
            e.stopPropagation();
            onSelect?.(c.id);
          }}
        >
          <sphereGeometry args={[1, 10, 8]} />
          <meshStandardMaterial
            color={
              selectedId === c.id
                ? theme.accent
                : c.retrieved
                  ? theme.accent
                  : theme.inkTertiary
            }
            transparent
            opacity={c.retrieved ? 0.55 + c.relevance * 0.45 : 0.12}
            emissive={c.retrieved ? theme.accent : theme.bg}
            emissiveIntensity={selectedId === c.id ? 0.7 : c.retrieved ? 0.28 : 0}
          />
        </mesh>
      ))}
    </group>
  );
}
