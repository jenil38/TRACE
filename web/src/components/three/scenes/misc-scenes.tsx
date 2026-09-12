"use client";

import * as React from "react";
import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { RetrievalChunk, RiskComponents } from "@/types";
import {
  CameraRig,
  DocumentLayer,
  ProcessingNode,
  RetrievalPoints,
  RiskField,
  SceneField,
  SceneLights,
  useSceneTheme,
} from "@/components/three/primitives";
import { use3DEnabled } from "@/hooks";

/* ------------------------------------------------------- document stack -- */

/**
 * The processing layers of one document as separated planes:
 * raw scan -> deskewed -> OCR text layer -> chunk boxes.
 * This is the clearest possible explanation of what the pipeline actually did.
 */
export function DocumentStackScene({
  layers,
  activeIndex,
  onSelect,
}: {
  layers: { label: string; status?: "ok" | "warn" | "critical" | "processing" }[];
  activeIndex: number | null;
  onSelect: (i: number | null) => void;
}) {
  const theme = useSceneTheme();
  const caps = use3DEnabled();

  return (
    <>
      <SceneLights />
      <fog attach="fog" args={[`#${theme.bg.getHexString()}`, 40, 130]} />
      <CameraRig distance={40} ambient={caps.ambient} autoRotate={activeIndex === null} />
      <group onPointerMissed={() => onSelect(null)}>
        {layers.map((l, i) => (
          <DocumentLayer
            key={l.label}
            index={i}
            total={layers.length}
            label={l.label}
            status={l.status}
            active={activeIndex === i}
            theme={theme}
            onSelect={() => onSelect(i)}
          />
        ))}
      </group>
    </>
  );
}

/* ---------------------------------------------------- processing pipeline -- */

const STAGE_LABELS = [
  "intake",
  "scan",
  "extract",
  "ocr",
  "layout",
  "chunk",
  "classify",
  "fields",
  "embed",
  "index",
];

export function ProcessingPipelineScene({
  currentStage,
  failedStage,
}: {
  currentStage: number;
  failedStage?: number;
}) {
  const theme = useSceneTheme();
  const caps = use3DEnabled();

  const positions = React.useMemo(
    () =>
      STAGE_LABELS.map((_, i) => {
        const t = i / (STAGE_LABELS.length - 1);
        const x = (t - 0.5) * 40;
        const y = Math.sin(t * Math.PI) * 4.5;
        return [x, y, 0] as [number, number, number];
      }),
    [],
  );

  return (
    <>
      <SceneLights />
      <fog attach="fog" args={[`#${theme.bg.getHexString()}`, 40, 140]} />
      <CameraRig distance={38} ambient={caps.ambient} enabled={false} />

      {positions.slice(0, -1).map((p, i) => {
        const complete = failedStage === undefined ? i < currentStage : i < failedStage;
        const broken = failedStage !== undefined && i === failedStage - 1;
        return (
          <Line
            key={i}
            points={[p, positions[i + 1]]}
            color={broken ? theme.critical : complete ? theme.accent : theme.line}
            lineWidth={broken ? 1.6 : 1}
            transparent
            opacity={broken ? 0.9 : complete ? 0.6 : 0.22}
            dashed={broken}
            dashSize={0.6}
            gapSize={0.6}
          />
        );
      })}

      {/* flow particle between the active pair only - never all edges */}
      {failedStage === undefined &&
        currentStage < positions.length - 1 &&
        caps.ambient && (
          <FlowParticle
            from={positions[currentStage]}
            to={positions[currentStage + 1]}
            color={theme.accent}
          />
        )}

      {positions.map((p, i) => (
        <ProcessingNode
          key={STAGE_LABELS[i]}
          position={p}
          label={STAGE_LABELS[i]}
          theme={theme}
          state={
            failedStage !== undefined && i === failedStage
              ? "failed"
              : i < currentStage
                ? "complete"
                : i === currentStage
                  ? "active"
                  : "idle"
          }
        />
      ))}
    </>
  );
}

function FlowParticle({
  from,
  to,
  color,
}: {
  from: [number, number, number];
  to: [number, number, number];
  color: THREE.Color;
}) {
  const ref = React.useRef<THREE.Mesh>(null);
  const a = React.useMemo(() => new THREE.Vector3(...from), [from]);
  const b = React.useMemo(() => new THREE.Vector3(...to), [to]);

  useFrame((s) => {
    if (!ref.current) return;
    const t = (s.clock.elapsedTime % 1.6) / 1.6;
    ref.current.position.lerpVectors(a, b, t);
    const m = ref.current.material as THREE.MeshBasicMaterial;
    m.opacity = Math.sin(t * Math.PI);
  });

  return (
    <mesh ref={ref}>
      <sphereGeometry args={[0.22, 8, 6]} />
      <meshBasicMaterial color={color} transparent />
    </mesh>
  );
}

/* --------------------------------------------------------- risk field ---- */

export function RiskFieldScene({ components }: { components: RiskComponents }) {
  const theme = useSceneTheme();
  const caps = use3DEnabled();
  return (
    <>
      <SceneLights />
      <fog attach="fog" args={[`#${theme.bg.getHexString()}`, 30, 110]} />
      <CameraRig distance={40} ambient={caps.ambient} autoRotate />
      <RiskField components={components} theme={theme} ambient={caps.ambient} />
    </>
  );
}

/* ------------------------------------------------------- retrieval space -- */

/**
 * Semantic neighbourhood the answer was drawn from - and, just as importantly,
 * what was excluded below the relevance threshold.
 */
export function RetrievalSpaceScene({
  chunks,
  selectedId,
  onSelect,
}: {
  chunks: RetrievalChunk[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const theme = useSceneTheme();
  const caps = use3DEnabled();
  const retrieved = React.useMemo(() => chunks.filter((c) => c.retrieved), [chunks]);

  return (
    <>
      <SceneLights />
      <SceneField theme={theme} size={80} y={-14} />
      <CameraRig distance={54} ambient={caps.ambient} autoRotate={!selectedId} />

      {/* the query itself, at the origin */}
      <mesh>
        <octahedronGeometry args={[1.4, 0]} />
        <meshStandardMaterial
          color={theme.accent}
          emissive={theme.accent}
          emissiveIntensity={0.8}
        />
      </mesh>

      {retrieved.map((c) => (
        <Line
          key={`ql-${c.id}`}
          points={[[0, 0, 0], c.projection]}
          color={theme.accent}
          lineWidth={0.5 + c.relevance}
          transparent
          opacity={0.1 + c.relevance * 0.4}
        />
      ))}

      <group onPointerMissed={() => onSelect(null)}>
        <RetrievalPoints
          chunks={chunks}
          theme={theme}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      </group>
    </>
  );
}
