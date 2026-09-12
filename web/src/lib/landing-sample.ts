import type { ConstellationLink, ConstellationNode } from "@/types";

/**
 * Illustrative data for the public landing page only.
 *
 * The landing page is unauthenticated, so it cannot call the API - and it
 * should not: showing a real customer's portfolio on a marketing page would be
 * a data leak. This is a small, obviously fictional portfolio whose only job is
 * to demonstrate what the constellation encodes.
 *
 * Everything behind the sign-in wall is live data from the backend.
 */

const SAMPLE: Array<[string, string, number, number, number, number, boolean]> = [
  // caseNumber, title, ageDays, risk, confidence, documents, requiresReview
  ["CLM-2024-88431", "Vehicle total-loss claim", 6, 78, 0.81, 8, true],
  ["CLM-2024-88102", "Repeat repair billing", 22, 91, 0.88, 19, true],
  ["CLM-2024-87994", "Windscreen dispute", 15, 63, 0.86, 5, false],
  ["CLM-2024-88510", "Escape of water", 9, 74, 0.77, 12, true],
  ["CLM-2024-88604", "Storm damage - warehouse", 1, 41, 0.72, 4, false],
  ["CLM-2024-88377", "Third-party liability", 12, 57, 0.84, 7, false],
  ["CLM-2024-88221", "Medical expenses", 18, 66, 0.69, 9, true],
  ["CLM-2024-86550", "Salvage valuation review", 51, 87, 0.9, 31, true],
  ["CLM-2024-88690", "Trip cancellation", 0, 22, 0.93, 3, false],
  ["CLM-2024-88012", "Business interruption", 27, 34, 0.94, 6, false],
  ["CLM-2024-87730", "Cargo loss in transit", 33, 71, 0.79, 14, true],
  ["CLM-2024-88455", "Accidental damage", 7, 29, 0.91, 4, false],
  ["CLM-2024-88301", "Bodily injury", 14, 59, 0.83, 11, false],
  ["CLM-2024-87411", "Contents theft", 60, 48, 0.92, 8, false],
];

function bandFor(score: number): ConstellationNode["riskBand"] {
  if (score >= 85) return "CRITICAL";
  if (score >= 70) return "HIGH";
  if (score >= 55) return "ELEVATED";
  if (score >= 30) return "GUARDED";
  return "LOW";
}

export const LANDING_NODES: ConstellationNode[] = SAMPLE.map(
  ([caseNumber, title, ageDays, risk, confidence, documents, requiresReview]) => ({
    id: caseNumber,
    caseNumber,
    title,
    position: [
      (Math.min(ageDays, 60) / 60) * 44 - 22,
      (risk / 100) * 28 - 14,
      ((confidence - 0.6) / 0.4) * 32 - 16,
    ],
    riskScore: risk,
    riskBand: bandFor(risk),
    confidence,
    documents,
    state: requiresReview ? "IN_REVIEW" : "ANALYSIS",
    requiresReview,
    ageDays,
  }),
);

/** Three cases sharing a repair vendor - the cross-case signal the edges show. */
export const LANDING_LINKS: ConstellationLink[] = [
  {
    id: "L-1",
    from: "CLM-2024-88431",
    to: "CLM-2024-88102",
    sharedEntity: "Kestrel Autoworks Ltd",
    strength: 0.7,
  },
  {
    id: "L-2",
    from: "CLM-2024-88102",
    to: "CLM-2024-86550",
    sharedEntity: "Kestrel Autoworks Ltd",
    strength: 0.7,
  },
  {
    id: "L-3",
    from: "CLM-2024-88431",
    to: "CLM-2024-87994",
    sharedEntity: "Kestrel Autoworks Ltd",
    strength: 0.6,
  },
];

export const DEMO_CASE_NUMBER = "CLM-2024-88431";
