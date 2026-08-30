"use client";

import * as React from "react";
import { Canvas, type CanvasProps } from "@react-three/fiber";

/**
 * The only module that statically imports react-three-fiber.
 *
 * SceneWrapper loads this via next/dynamic({ ssr: false }), which is what
 * actually keeps three.js out of every route's initial payload. Importing
 * Canvas directly in SceneWrapper would pull ~450 kB into any bundle that
 * merely *references* a scene, defeating the whole lazy-loading design.
 */
export default function CanvasHost({
  children,
  camera,
  frameloop,
  label,
  onContextLost,
}: {
  children: React.ReactNode;
  camera: CanvasProps["camera"];
  frameloop: "always" | "demand";
  label: string;
  onContextLost: () => void;
}) {
  return (
    <Canvas
      camera={camera}
      dpr={[1, 1.75]}
      frameloop={frameloop}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener("webglcontextlost", (e) => {
          e.preventDefault();
          onContextLost();
        });

      }}
      // No positioning class here on purpose. R3F sizes its own wrapper with
      // inline `position:relative; width:100%; height:100%` and measures that
      // box to size the drawing buffer; a Tailwind `!absolute` overrode the
      // inline position, the wrapper measured zero at creation, and the
      // renderer fell back to its default 300x150 canvas. The parent already
      // supplies the box — let R3F fill it.
      aria-label={label}
    >
      {children}
    </Canvas>
  );
}
