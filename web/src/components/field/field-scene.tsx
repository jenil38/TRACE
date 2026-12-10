"use client";

import * as React from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { field } from "./field-store";

/**
 * The Evidence Intelligence Field.
 *
 * This replaces a drifting particle cloud with a soft-lit orb. That version had
 * the two failure modes its own comment warned about: 600 additive motes read
 * as a starfield, and a 46-unit additive disc read as a glowing ball. Both are
 * the "deep space" cliché rather than the forensic environment this product is
 * about, and neither said anything about evidence.
 *
 * What replaces them is *structured*:
 *
 *   LATTICE   a ground plane of measured points receding to a horizon. An
 *             analytical grid, not a void - the surface a case is laid out on.
 *             A slow travelling wave keeps it alive without anything orbiting.
 *
 *   PLANES    sparse upright rectangles suspended at depth. These are document
 *             surfaces: the actual material of the product, seen edge-on and
 *             far away. They are what makes the space read as an archive.
 *
 *   FILAMENTS thin connections between a few plane positions - relationships
 *             across evidence, the thing the product exists to find.
 *
 * Budget stays three draw calls: two instanced meshes and one merged line
 * geometry. Everything animates by mutating instance matrices and material
 * uniforms - no per-frame allocation, nothing that touches the reconciler.
 */

const GRID_X = 44;
const GRID_Z = 26;
const LATTICE_COUNT = GRID_X * GRID_Z;
const PLANE_COUNT = 14;

/** Read live theme tokens so the field never hard-codes a colour. */
function useFieldColours() {
  const [colours, setColours] = React.useState(() => ({
    bloom: new THREE.Color("#D9C49A"),
    mote: new THREE.Color("#DCD2BE"),
    warm: new THREE.Color("#F2A63B"),
  }));

  React.useEffect(() => {
    const read = () => {
      const cs = getComputedStyle(document.documentElement);
      const hsl = (name: string, fallback: string) => {
        const raw = cs.getPropertyValue(name).trim();
        return raw
          ? new THREE.Color(`hsl(${raw.replace(/\s+/g, " ")})`)
          : new THREE.Color(fallback);
      };
      setColours({
        bloom: hsl("--field-bloom", "#D9C49A"),
        mote: hsl("--field-particle", "#DCD2BE"),
        warm: hsl("--signal-warm", "#F2A63B"),
      });
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => mo.disconnect();
  }, []);

  return colours;
}

export function FieldScene({ intensity = 1 }: { intensity?: number }) {
  const colours = useFieldColours();
  const { pointer } = useThree();

  const lattice = React.useRef<THREE.InstancedMesh>(null);
  const planes = React.useRef<THREE.InstancedMesh>(null);
  const filaments = React.useRef<THREE.LineSegments>(null);
  const rig = React.useRef<THREE.Group>(null);

  /** Fixed lattice coordinates. The frame loop only reads these. */
  const points = React.useMemo(() => {
    const out = new Float32Array(LATTICE_COUNT * 2);
    let i = 0;
    for (let gz = 0; gz < GRID_Z; gz++) {
      for (let gx = 0; gx < GRID_X; gx++) {
        out[i++] = (gx / (GRID_X - 1) - 0.5) * 128; // x
        out[i++] = -(gz / (GRID_Z - 1)) * 104 - 4; // z, receding
      }
    }
    return out;
  }, []);

  /** Document planes: position, rotation and size, generated once. */
  const planeSeeds = React.useMemo(() => {
    const out: {
      pos: [number, number, number];
      rotY: number;
      scale: [number, number];
      phase: number;
    }[] = [];
    for (let i = 0; i < PLANE_COUNT; i++) {
      const depth = -14 - Math.random() * 96;
      out.push({
        pos: [
          (Math.random() - 0.5) * 118,
          -13 + Math.random() * 7,
          depth,
        ],
        // Near edge-on, so they read as sheets in space rather than billboards.
        rotY: (Math.random() - 0.5) * 1.1,
        scale: [3.0 + Math.random() * 2.2, 4.0 + Math.random() * 2.6],
        phase: Math.random() * Math.PI * 2,
      });
    }
    return out;
  }, []);

  const dummy = React.useMemo(() => new THREE.Object3D(), []);

  /** Connections between a subset of plane positions. */
  const filamentGeometry = React.useMemo(() => {
    const segs: number[] = [];
    for (let i = 0; i < PLANE_COUNT - 1; i += 2) {
      const a = planeSeeds[i].pos;
      const b = planeSeeds[i + 1].pos;
      // One elbow so the run reads as a routed connection, not a raw chord.
      const mid: [number, number, number] = [
        (a[0] + b[0]) / 2,
        Math.min(a[1], b[1]) - 3,
        (a[2] + b[2]) / 2,
      ];
      segs.push(a[0], a[1], a[2], mid[0], mid[1], mid[2]);
      segs.push(mid[0], mid[1], mid[2], b[0], b[1], b[2]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(segs, 3));
    return g;
  }, [planeSeeds]);

  React.useEffect(() => () => filamentGeometry.dispose(), [filamentGeometry]);

  // Smoothed toward the store's targets so a state change eases in.
  const energy = React.useRef(0.35);
  const coherence = React.useRef(0.25);
  const pulse = React.useRef({ t: -1 });
  const conflict = React.useRef({ t: -1, severity: 0 });
  const parallax = React.useRef({ x: 0, y: 0 });

  useFrame((state, delta) => {
    const s = field.get();
    const dim = s.dimmed ? 0.4 : 1;
    const d = Math.min(delta, 0.05);

    energy.current += (s.energy - energy.current) * d * 2.2;
    coherence.current += (s.coherence - coherence.current) * d * 2.2;

    if (field.takePulse()) pulse.current.t = 0;
    if (pulse.current.t >= 0) pulse.current.t += d;
    if (pulse.current.t > 2.2) pulse.current.t = -1;

    const tookConflict = field.takeConflict();
    if (tookConflict) conflict.current = { t: 0, severity: tookConflict.severity };
    if (conflict.current.t >= 0) conflict.current.t += d;
    if (conflict.current.t > 2.4) conflict.current.t = -1;

    const time = state.clock.elapsedTime;

    // --- camera rig: pointer parallax --------------------------------------
    // The whole field leans a few degrees toward the pointer. This is what
    // makes a flat backdrop read as a space you are standing in.
    if (rig.current) {
      parallax.current.x += (pointer.x * 2.6 - parallax.current.x) * d * 1.6;
      parallax.current.y += (pointer.y * 1.4 - parallax.current.y) * d * 1.6;
      rig.current.position.x = -parallax.current.x;
      rig.current.rotation.y = parallax.current.x * 0.010;
      rig.current.rotation.x = parallax.current.y * 0.010;
    }

    // --- lattice ------------------------------------------------------------
    const grid = lattice.current;
    if (grid) {
      // A single wave crossing the plane. One travelling front reads as a
      // survey sweep; several overlapping ones read as water.
      const front = ((time * 5.5) % 190) - 72;
      for (let i = 0; i < LATTICE_COUNT; i++) {
        const x = points[i * 2];
        const z = points[i * 2 + 1];

        const dist = Math.abs(z - front);
        const lift = Math.max(0, 1 - dist / 26);
        const y = -15 + lift * lift * 2.4;

        dummy.position.set(x, y, z);
        // Depth attenuation: far points shrink so the grid recedes properly
        // instead of tiling flat to the horizon.
        const near = 1 - Math.min(1, -z / 112);
        dummy.scale.setScalar((0.05 + near * 0.09 + lift * 0.16) * intensity);
        dummy.updateMatrix();
        grid.setMatrixAt(i, dummy.matrix);
      }
      grid.instanceMatrix.needsUpdate = true;

      const mat = grid.material as THREE.MeshBasicMaterial;
      let opacity = (0.20 + energy.current * 0.16) * dim * intensity;
      if (pulse.current.t >= 0) {
        const p = 1 - pulse.current.t / 2.2;
        opacity += p * p * 0.18;
      }
      mat.opacity = opacity;
      mat.color.copy(colours.mote);
    }

    // --- document planes ----------------------------------------------------
    const sheets = planes.current;
    if (sheets) {
      for (let i = 0; i < PLANE_COUNT; i++) {
        const p = planeSeeds[i];
        // Very slow vertical breathing so the archive is not dead still.
        const bob = Math.sin(time * 0.16 + p.phase) * 0.5;
        dummy.position.set(p.pos[0], p.pos[1] + bob, p.pos[2]);
        dummy.rotation.set(0, p.rotY + Math.sin(time * 0.07 + p.phase) * 0.05, 0);
        dummy.scale.set(p.scale[0], p.scale[1], 1);
        dummy.updateMatrix();
        sheets.setMatrixAt(i, dummy.matrix);
      }
      sheets.instanceMatrix.needsUpdate = true;

      const mat = sheets.material as THREE.MeshBasicMaterial;
      mat.opacity = (0.022 + energy.current * 0.02) * dim * intensity;
      mat.color.copy(colours.bloom);
    }

    // --- filaments ----------------------------------------------------------
    const lines = filaments.current;
    if (lines) {
      const mat = lines.material as THREE.LineBasicMaterial;
      let a = (0.05 + coherence.current * 0.07) * dim;
      if (conflict.current.t >= 0) {
        // A contradiction warms the connections rather than flashing anything.
        const c = 1 - conflict.current.t / 2.4;
        a += c * c * 0.14 * conflict.current.severity;
        mat.color.lerpColors(
          colours.mote,
          colours.warm,
          Math.min(1, c * conflict.current.severity * 1.4),
        );
      } else {
        mat.color.copy(colours.mote);
      }
      mat.opacity = a;
    }
  });

  return (
    // No tilt. The lattice is a horizontal plane below eye level; perspective
    // alone makes it recede to a horizon. Rotating the group swung the far rows
    // up above the camera, which is why the field rendered as pure black.
    <group ref={rig}>
      <instancedMesh
        ref={lattice}
        args={[undefined, undefined, LATTICE_COUNT]}
        frustumCulled={false}
      >
        {/* Squares, not circles. A round mote is a star; a square node is a
            measured point on a grid. */}
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          transparent
          opacity={0.18}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </instancedMesh>

      <instancedMesh
        ref={planes}
        args={[undefined, undefined, PLANE_COUNT]}
        frustumCulled={false}
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          transparent
          opacity={0.06}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </instancedMesh>

      <lineSegments ref={filaments} geometry={filamentGeometry}>
        <lineBasicMaterial
          color={colours.mote}
          transparent
          opacity={0.06}
          depthWrite={false}
        />
      </lineSegments>
    </group>
  );
}
