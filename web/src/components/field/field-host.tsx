"use client";

import * as React from "react";
import { Canvas } from "@react-three/fiber";
import { FieldScene } from "./field-scene";

/**
 * The field's WebGL context.
 *
 * Split from `FieldCanvas` for the same reason `canvas-host` is split from
 * `SceneWrapper`: this is the only module that statically imports r3f, so the
 * three.js chunk is fetched exactly when the field is actually mounted rather
 * than by anything that merely references it.
 *
 * **React owns the measurement, not R3F.** Left to itself, R3F sizes its
 * drawing buffer from a ResizeObserver on a wrapper it creates. In this app it
 * consistently read zero on that first callback - the host is dynamically
 * imported, so it mounts after layout has settled and no further resize ever
 * arrives to correct it. The renderer kept its default 300x150 buffer and
 * stretched it across the whole viewport, which is exactly why the field looked
 * like an almost-black screen with a faint smear rather than a lattice.
 *
 * Measuring here and passing explicit pixel dimensions removes the dependency
 * on that observer firing at a useful moment. The canvas is not rendered at all
 * until there is a real box to render into, so there is no wrong-sized first
 * frame to correct.
 *
 * DPR is capped tighter than the bounded scenes (1.25 vs 1.75) because this one
 * is full-bleed. `depth` and `stencil` are off: the field is unlit additive
 * geometry with no occlusion, so neither buffer is ever read.
 */
export default function FieldHost({ intensity }: { intensity: number }) {
  const [lost, setLost] = React.useState(false);
  const [hidden, setHidden] = React.useState(false);
  const [size, setSize] = React.useState<{ w: number; h: number } | null>(null);
  const boxRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width < 2 || height < 2) return;
      setSize((prev) =>
        prev && Math.abs(prev.w - width) < 1 && Math.abs(prev.h - height) < 1
          ? prev
          : { w: Math.round(width), h: Math.round(height) },
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A backgrounded tab should cost nothing. `frameloop="never"` stops the rAF
  // loop entirely rather than merely skipping draws.
  React.useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Context loss on an ambient layer is not worth a retry banner - the CSS
  // floor painted underneath by `FieldCanvas` is already a complete fallback.
  if (lost) return null;

  return (
    <div ref={boxRef} className="absolute inset-0">
      {size && (
        <Canvas
          key={`${size.w}x${size.h}`}
          style={{ width: size.w, height: size.h }}
          camera={{ position: [0, 0, 40], fov: 50 }}
          dpr={[1, 1.25]}
          frameloop={hidden ? "never" : "always"}
          gl={{
            antialias: false,
            alpha: true,
            powerPreference: "low-power",
            depth: false,
            stencil: false,
          }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener("webglcontextlost", (e) => {
              e.preventDefault();
              setLost(true);
            });
          }}
        >
          <FieldScene intensity={intensity} />
        </Canvas>
      )}
    </div>
  );
}
