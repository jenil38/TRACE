import type {
  CaseState,
  DocClass,
  EscalationReason,
  RiskBand,
} from "@/types";

/** Timestamps are real now, so `now` defaults to the actual clock. Callers may
 *  still pass an explicit reference point for deterministic rendering. */

export function formatMoney(value: number, currency = "GBP") {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatMoneyExact(value: number, currency = "GBP") {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(value);
}

export function formatNumber(value: number) {
  return new Intl.NumberFormat("en-GB").format(value);
}

export function formatPercent(value: number, digits = 0) {
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

export function formatDateTime(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

export function formatTime(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

export function relativeTime(iso: string, now: Date = new Date()) {
  const diff = now.getTime() - new Date(iso).getTime();
  const mins = Math.round(diff / 60000);
  if (Math.abs(mins) < 1) return "just now";
  if (Math.abs(mins) < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return `${days}d ago`;
  return formatDate(iso);
}

/** SLA headroom, signed: negative means breached. */
export function slaHeadroom(iso: string, now: Date = new Date()) {
  const diff = new Date(iso).getTime() - now.getTime();
  const hours = diff / 3600000;
  const days = Math.floor(Math.abs(hours) / 24);
  const rem = Math.floor(Math.abs(hours) % 24);
  const label = days > 0 ? `${days}d ${rem}h` : `${rem}h`;
  return {
    hours,
    breached: hours < 0,
    atRisk: hours >= 0 && hours < 48,
    label: hours < 0 ? `${label} overdue` : `${label} left`,
  };
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}

export function riskBandOf(score: number): RiskBand {
  if (score >= 85) return "CRITICAL";
  if (score >= 70) return "HIGH";
  if (score >= 55) return "ELEVATED";
  if (score >= 30) return "GUARDED";
  return "LOW";
}

export const CASE_STATE_LABEL: Record<CaseState, string> = {
  DRAFT: "Draft",
  INTAKE: "Intake",
  ANALYSIS: "Analysis",
  BLOCKED: "Blocked",
  IN_REVIEW: "In review",
  READY_FOR_DECISION: "Ready for decision",
  DECIDED: "Decided",
  CLOSED: "Closed",
  WITHDRAWN: "Withdrawn",
};

export const DOC_CLASS_LABEL: Record<DocClass, string> = {
  CLAIM_FORM: "Claim form",
  INCIDENT_STATEMENT: "Incident statement",
  POLICE_REPORT: "Police report",
  REPAIR_INVOICE: "Repair invoice",
  EMAIL_THREAD: "Email thread",
  WITNESS_STATEMENT: "Witness statement",
  POLICY_SCHEDULE: "Policy schedule",
  RECEIPT: "Receipt",
  REGISTRATION: "Registration",
  ASSESSOR_REPORT: "Assessor report",
  PHOTO: "Photograph",
  UNKNOWN: "Unclassified",
};

export const ESCALATION_LABEL: Record<EscalationReason, string> = {
  LOW_CONFIDENCE: "Low confidence",
  CONTRADICTION: "Contradiction",
  HIGH_RISK: "High risk",
  AUTHORITY_LIMIT: "Authority limit",
  EVIDENCE_GAP: "Evidence gap",
  POLICY_CONFLICT: "Policy conflict",
  INGESTION_FAILURE: "Ingestion failure",
};

export const ESCALATION_RULE: Record<EscalationReason, string> = {
  LOW_CONFIDENCE: "R1 · a finding scored below 0.70",
  CONTRADICTION: "R2 · an open contradiction of severity MEDIUM or higher",
  HIGH_RISK: "R3 · composite risk at or above 70",
  AUTHORITY_LIMIT: "R4 · claim value exceeds the assignee's authority limit",
  EVIDENCE_GAP: "R5 · a required evidence type is missing",
  POLICY_CONFLICT: "R6 · a retrieved clause conflicts with the proposed outcome",
  INGESTION_FAILURE: "R7 · a document failed ingestion and was not superseded",
};

export function confidenceLabel(c: number) {
  if (c >= 0.92) return "High";
  if (c >= 0.7) return "Moderate";
  return "Low";
}
