/**
 * Domain types - the contract.
 *
 * These shapes are the API response shapes from docs/08-api-spec.md. The mock
 * layer in src/data returns exactly these, so Phase 2 replaces function bodies
 * (fixture -> fetch) without touching a single component.
 */

/* ------------------------------------------------------------------ case -- */

export type CaseState =
  | "DRAFT"
  | "INTAKE"
  | "ANALYSIS"
  | "BLOCKED"
  | "IN_REVIEW"
  | "READY_FOR_DECISION"
  | "DECIDED"
  | "CLOSED"
  | "WITHDRAWN";

export type CaseType =
  | "AUTO_CLAIM"
  | "PROPERTY_CLAIM"
  | "LIABILITY"
  | "FRAUD_REFERRAL"
  | "MEDICAL_CLAIM"
  | "TRAVEL_CLAIM";

export type Priority = "LOW" | "NORMAL" | "HIGH" | "URGENT";

export type RiskBand = "LOW" | "GUARDED" | "ELEVATED" | "HIGH" | "CRITICAL";

export type CaseOutcome =
  | "APPROVED"
  | "PARTIALLY_APPROVED"
  | "DENIED"
  | "WITHDRAWN"
  | "REFERRED";

/** The four weighted components behind every risk score. Never shown alone. */
export interface RiskComponents {
  evidenceIntegrity: number;
  behavioural: number;
  financial: number;
  policyAlignment: number;
}

export interface CaseCounts {
  documents: number;
  documentsReady: number;
  documentsProcessing: number;
  documentsFailed: number;
  entities: number;
  findings: number;
  findingsPending: number;
  contradictions: number;
  contradictionsOpen: number;
  gaps: number;
  notes: number;
}

export interface CaseSummary {
  id: string;
  caseNumber: string;
  title: string;
  caseType: CaseType;
  state: CaseState;
  priority: Priority;
  /** null until the case has been scored at least once */
  riskScore: number | null;
  riskBand: RiskBand | null;
  riskComponents: Partial<RiskComponents> & Record<string, number>;
  confidence: number | null;
  claimValue: number;
  currency: string;
  assignee: UserRef | null;
  archived: boolean;
  openedAt: string | null;
  updatedAt: string;
  slaDueAt: string | null;
  decidedAt?: string | null;
  outcome?: CaseOutcome | null;
  tags: string[];
  counts: Partial<CaseCounts> & Record<string, number>;
  /** case ids sharing >= 1 entity - the constellation edges */
  linkedCaseIds: string[];
  escalationReasons: EscalationReason[];
}

export interface CaseDetail extends CaseSummary {
  description?: string | null;
  policyNumber: string | null;
  incidentDate: string | null;
  reportedDate: string | null;
  claimant: string | null;
  outcomeRationale?: string | null;
  createdBy?: UserRef | null;
}

/** Grounded case brief. Every section's sentences carry citations. */
export interface CaseBrief {
  id: string;
  confidence: number;
  modelId: string;
  promptVersion: string;
  generatedAt: string;
  sections: BriefSection[];
}

export interface BriefSection {
  heading: string;
  body: string;
  citations: Citation[];
}

/* -------------------------------------------------------------- documents -- */

export type DocumentStatus =
  | "UPLOADED"
  | "QUEUED"
  | "VALIDATING"
  | "EXTRACTING"
  | "OCR"
  | "PARSING"
  | "CHUNKING"
  | "EMBEDDING"
  | "INDEXING"
  | "ANALYSING"
  | "READY"
  | "FAILED"
  | "SUPERSEDED"
  | "QUARANTINED";

export type DocClass =
  | "INCIDENT_STATEMENT"
  | "CLAIM_FORM"
  | "POLICE_REPORT"
  | "REPAIR_INVOICE"
  | "EMAIL_THREAD"
  | "WITNESS_STATEMENT"
  | "POLICY_SCHEDULE"
  | "RECEIPT"
  | "REGISTRATION"
  | "ASSESSOR_REPORT"
  | "PHOTO"
  | "UNKNOWN";

/** Ordered ingestion stages - these map 1:1 onto the pipeline visual. */
export const PIPELINE_STAGES = [
  "UPLOAD",
  "VALIDATION",
  "OCR",
  "PARSING",
  "CHUNKING",
  "EMBEDDINGS",
  "RETRIEVAL",
  "ANALYSIS",
  "REVIEW",
] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export interface DocumentRecord {
  id: string;
  caseId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  docClass: DocClass;
  docClassConfidence: number | null;
  status: DocumentStatus;
  /** index into PIPELINE_STAGES that has completed; -1 = not started */
  stageIndex: number;
  failureStage?: string | null;
  failureCode?: string | null;
  failureMessage?: string | null;
  retryCount: number;
  extractionMethod: string | null;
  pageCount: number | null;
  requiresOcr: boolean;
  ocrUsed: boolean;
  ocrConfidence: number | null;
  textLayerCoverage: number | null;
  language: string | null;
  hasTables: boolean;
  charCount: number;
  chunkCount: number;
  chunkStrategy: string | null;
  isPolicy: boolean;
  docMetadata: Record<string, unknown>;
  uploadedBy: UserRef | null;
  uploadedAt: string;
  ingestedAt: string | null;
}

export interface PageRecord {
  pageNumber: number;
  ocrConfidence: number | null;
  /** normalised 0..1 boxes of extracted regions, for the overlay */
  regions: ExtractRegion[];
  excerpt: string;
}

export interface ExtractRegion {
  id: string;
  label: string;
  bbox: BBox;
  confidence: number;
  kind: "field" | "table" | "signature" | "heading" | "body";
}

/** normalised 0..1 relative to the page */
export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/* --------------------------------------------------------------- findings -- */

export type FindingType =
  | "EXTRACTION"
  | "SUMMARY"
  | "RISK_SIGNAL"
  | "POLICY_MATCH"
  | "TIMELINE_EVENT"
  | "ANOMALY";

export type FindingStatus =
  | "PROPOSED"
  | "ACCEPTED"
  | "REJECTED"
  | "SUPERSEDED"
  | "DISPUTED";

export interface Citation {
  id: string;
  documentId: string;
  documentName: string;
  page: number;
  bbox: BBox | null;
  quote: string;
  relevance: number;
  /** Present for server-produced citations; drives the chunk deep-link. */
  chunkId?: string | null;
  rank?: number | null;
}

/**
 * Base props for anything rendering model output. Enforcing confidence +
 * citations at the type level makes an ungrounded assertion a compile error.
 */
export interface AiOutput {
  confidence: number;
  citations: Citation[];
  modelId: string;
  promptVersion: string;
}

export interface Finding extends AiOutput {
  id: string;
  caseId: string;
  findingType: FindingType;
  category: string;
  label: string;
  detail: string | null;
  value: string | null;
  status: FindingStatus;
  sourceDocumentId?: string | null;
  decidedBy?: UserRef | null;
  decidedAt?: string | null;
  autoAccepted: boolean;
  createdAt: string;
}

/* ---------------------------------------------------------- contradiction -- */

export type ContradictionKind =
  | "VALUE_MISMATCH"
  | "TIMELINE_CONFLICT"
  | "IDENTITY_CONFLICT"
  | "POLICY_CONFLICT"
  | "SEMANTIC";

export type Severity = "LOW" | "MEDIUM" | "HIGH";

export interface Contradiction {
  id: string;
  caseId: string;
  kind: ContradictionKind;
  severity: Severity;
  title: string;
  description: string;
  category?: string | null;
  status: "OPEN" | "RESOLVED" | "DISMISSED";
  sides: ContradictionSide[];
  detectedBy: string;
  detectedAt: string;
  resolution?: string | null;
  resolutionNote?: string | null;
  resolvedAt?: string | null;
}

export interface ContradictionSide {
  findingId: string;
  label: string;
  value: string;
  documentId?: string | null;
  confidence?: number;
  citation: Citation | null;
}

/* --------------------------------------------------------------- entities -- */

export type EntityType =
  | "PERSON"
  | "ORG"
  | "VEHICLE"
  | "LOCATION"
  | "DATE"
  | "MONEY"
  | "MEASURE"
  | "POLICY_NUMBER"
  | "PHONE"
  | "EMAIL";

export interface CaseEntity {
  id: string;
  caseId: string;
  entityType: EntityType;
  value: string;
  role: string | null;
  mentionCount: number;
  documentIds: string[];
  confidence: number;
  /** entity appears in these other cases - drives the constellation links */
  crossCaseIds: string[];
}

/* ------------------------------------------------------------------ gaps -- */

export interface EvidenceGap {
  id: string;
  caseId: string;
  requiredType: string;
  label: string;
  rationale: string;
  status: "OPEN" | "SATISFIED" | "WAIVED";
  requestedAt: string | null;
}

/* ------------------------------------------------------------- policy ref -- */

export type PolicyEffect = "COVERS" | "EXCLUDES" | "LIMITS" | "REQUIRES";

export interface PolicyReference {
  id: string;
  caseId: string;
  clauseRef: string;
  title: string;
  effect: PolicyEffect;
  relevance: number;
  excerpt: string;
  documentId: string;
  page: number;
}

/* ------------------------------------------------------------------ note -- */

export interface CaseNote {
  id: string;
  caseId: string;
  author: UserRef;
  body: string;
  pinned: boolean;
  createdAt: string;
  anchor?: { documentId: string; documentName: string; page: number } | null;
}

/* ---------------------------------------------------------------- events -- */

export type ActorType = "USER" | "SYSTEM" | "MODEL" | "INTEGRATION";

export interface CaseEvent {
  id: string;
  caseId: string;
  caseNumber?: string;
  seq: number;
  type: string;
  actorType: ActorType;
  actorLabel: string;
  subjectType?: string | null;
  subjectId?: string | null;
  summary: string;
  detail?: string | null;
  occurredAt: string;
  meta?: Record<string, unknown>;
}

/* ---------------------------------------------------------------- review -- */

export type EscalationReason =
  | "LOW_CONFIDENCE"
  | "CONTRADICTION"
  | "HIGH_RISK"
  | "AUTHORITY_LIMIT"
  | "EVIDENCE_GAP"
  | "POLICY_CONFLICT"
  | "INGESTION_FAILURE";

export interface ReviewItem {
  id: string;
  caseId: string;
  caseNumber: string;
  caseTitle: string;
  reasons: EscalationReason[];
  riskScore: number;
  riskBand: RiskBand;
  claimValue: number;
  currency: string;
  confidence: number;
  openedAt: string;
  slaDueAt: string;
  assignedTo: UserRef | null;
  status: "PENDING" | "IN_PROGRESS" | "APPROVED" | "RETURNED";
  headline: string;
}

/* ----------------------------------------------------------------- users -- */

export type RoleName =
  | "VIEWER"
  | "ANALYST"
  | "SENIOR_ANALYST"
  | "REVIEWER"
  | "COMPLIANCE"
  | "OPS"
  | "ADMIN";

export interface UserRef {
  id: string;
  name: string;
  initials: string;
  role: RoleName;
}

/* ---------------------------------------------------------------- system -- */

export interface ServiceHealth {
  id: string;
  name: string;
  status: "OPERATIONAL" | "DEGRADED" | "DOWN";
  latencyMs: number;
  detail: string;
}

export interface PipelineThroughput {
  hour: string;
  ingested: number;
  failed: number;
  ocr: number;
}

export interface SystemHealth {
  services: ServiceHealth[];
  throughput: PipelineThroughput[];
  queueDepth: number;
  workers: { active: number; total: number };
  extractionFailureRate: number;
  extractionFailureDelta: number;
  meanIngestSeconds: number;
  ocrConfidenceBuckets: { bucket: string; count: number }[];
  evaluation: EvaluationMetric[];
}

export interface EvaluationMetric {
  key: string;
  label: string;
  value: number;
  gate: number;
  format: "percent" | "ratio";
  description: string;
}

/* ------------------------------------------------------------------ graph -- */

export type GraphNodeKind =
  | "document"
  | "entity"
  | "finding"
  | "policy"
  | "contradiction";

export interface GraphNodeDatum {
  id: string;
  kind: GraphNodeKind;
  label: string;
  sublabel?: string;
  /** 0..1 - drives node scale */
  weight: number;
  status?: "ok" | "warn" | "critical" | "processing";
  position: [number, number, number];
  href?: string;
}

export type GraphEdgeKind =
  | "extracted-from"
  | "mentions"
  | "cites"
  | "contradicts"
  | "governed-by";

export interface GraphEdgeDatum {
  id: string;
  from: string;
  to: string;
  kind: GraphEdgeKind;
  strength: number;
}

export interface CaseGraph {
  nodes: GraphNodeDatum[];
  edges: GraphEdgeDatum[];
}

/** Constellation node = one case placed by (age, risk, confidence). */
export interface ConstellationNode {
  id: string;
  caseNumber: string;
  title: string;
  position: [number, number, number];
  riskScore: number;
  riskBand: RiskBand;
  confidence: number;
  documents: number;
  state: CaseState;
  requiresReview: boolean;
  ageDays: number;
}

export interface ConstellationLink {
  id: string;
  from: string;
  to: string;
  sharedEntity: string;
  strength: number;
}

/* ------------------------------------------------------------- retrieval -- */

export interface RetrievalChunk {
  id: string;
  documentId: string;
  documentName: string;
  page: number;
  sectionPath: string | null;
  content: string;
  tokens: number;
  relevance: number;
  /** projected embedding coordinates for the retrieval-space scene */
  projection: [number, number, number];
  retrieved: boolean;
}

/* -------------------------------------------------------- command centre -- */

export interface CommandCenterData {
  metrics: {
    activeInvestigations: number;
    activeDelta: number;
    highRisk: number;
    highRiskDelta: number;
    requiresReview: number;
    requiresReviewDelta: number;
    processing: number;
    meanConfidence: number;
    confidenceDelta: number;
    extractionFailures: number;
    slaAtRisk: number;
  };
  cases: CaseSummary[];
  constellation: { nodes: ConstellationNode[]; links: ConstellationLink[] };
  activity: CaseEvent[];
  processingDocuments: DocumentRecord[];
  health: SystemHealth;
  alerts: SystemAlert[];
  confidenceTrend: { day: string; confidence: number; volume: number }[];
}

export interface SystemAlert {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  at: string;
  href?: string;
}
