"use client";

import dynamic from "next/dynamic";

/**
 * Every scene is loaded through here with `ssr: false`, so the ~450 kB three.js
 * chunk is never in any route's initial payload and is never fetched at all on
 * mobile (SceneWrapper gates the mount).
 *
 * There is deliberately **no `loading` placeholder**. Everything exported here
 * is rendered *inside* an R3F `<Canvas>`, where children are reconciled into
 * the three.js scene graph rather than the DOM — so a placeholder returning
 * markup throws `R3F: Div is not part of the THREE namespace!`, the error
 * boundary catches it, and the scene silently drops to its 2D fallback. That
 * failure looked exactly like a WebGL problem and was not one.
 *
 * Next renders nothing while the chunk is in flight, which is correct here:
 * SceneWrapper already paints a skeleton outside the canvas.
 */

export const CaseConstellationScene = dynamic(
  () =>
    import("./scenes/case-constellation").then((m) => m.CaseConstellationScene),
  { ssr: false },
);

export const EvidenceGraphScene = dynamic(
  () => import("./scenes/evidence-graph").then((m) => m.EvidenceGraphScene),
  { ssr: false },
);

export const DocumentStackScene = dynamic(
  () => import("./scenes/misc-scenes").then((m) => m.DocumentStackScene),
  { ssr: false },
);

export const ProcessingPipelineScene = dynamic(
  () => import("./scenes/misc-scenes").then((m) => m.ProcessingPipelineScene),
  { ssr: false },
);

export const RiskFieldScene = dynamic(
  () => import("./scenes/misc-scenes").then((m) => m.RiskFieldScene),
  { ssr: false },
);

export const RetrievalSpaceScene = dynamic(
  () => import("./scenes/misc-scenes").then((m) => m.RetrievalSpaceScene),
  { ssr: false },
);
