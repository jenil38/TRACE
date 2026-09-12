/**
 * Typed API client.
 *
 * Phase 1's `src/data/index.ts` was repository-shaped precisely so this swap
 * would be mechanical: the function names and return shapes are unchanged, only
 * the bodies moved from fixtures to `fetch`.
 */

import type {
  CaseDetail,
  CaseEvent,
  CaseSummary,
  Contradiction,
  DocumentRecord,
  Finding,
} from "@/types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000/api/v1";

const ACCESS_KEY = "eci.access";
const REFRESH_KEY = "eci.refresh";

/* --------------------------------------------------------------- tokens -- */

export const tokenStore = {
  get access() {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(ACCESS_KEY);
    } catch {
      return null;
    }
  },
  get refresh() {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(REFRESH_KEY);
    } catch {
      return null;
    }
  },
  set(access: string, refresh: string) {
    try {
      window.localStorage.setItem(ACCESS_KEY, access);
      window.localStorage.setItem(REFRESH_KEY, refresh);
    } catch {
      /* private mode - the session simply won't survive a reload */
    }
  },
  clear() {
    try {
      window.localStorage.removeItem(ACCESS_KEY);
      window.localStorage.removeItem(REFRESH_KEY);
    } catch {
      /* ignore */
    }
  },
};

/* ---------------------------------------------------------------- errors -- */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public traceId?: string,
    public title?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get isAuth() {
    return this.status === 401;
  }
  get isForbidden() {
    return this.status === 403;
  }
}

/* ---------------------------------------------------------------- client -- */

let refreshInFlight: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  const refresh = tokenStore.refresh;
  if (!refresh) return false;

  // Collapse concurrent 401s into one refresh, or a burst of parallel requests
  // would each rotate the token and trip the server's reuse detection.
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: refresh }),
      });
      if (!response.ok) {
        tokenStore.clear();
        return false;
      }
      const body = await response.json();
      tokenStore.set(body.accessToken, body.refreshToken);
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshInFlight = null), 0);
    }
  })();

  return refreshInFlight;
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  auth?: boolean;
  retryOn401?: boolean;
}

export async function request<T>(
  path: string,
  { body, auth = true, retryOn401 = true, headers, method, ...init }: RequestOptions = {},
): Promise<T> {
  const isForm = body instanceof FormData;
  // Supplying a body implies POST. Without this the call sites that omit
  // `method` (login, ask, search, createNote …) would issue a GET with a body,
  // which fetch rejects outright.
  const verb = method ?? (body !== undefined ? "POST" : "GET");

  const finalHeaders = new Headers(headers);
  if (!isForm && body !== undefined) {
    finalHeaders.set("Content-Type", "application/json");
  }
  if (auth) {
    const token = tokenStore.access;
    if (token) finalHeaders.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    method: verb,
    headers: finalHeaders,
    body: isForm ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401 && auth && retryOn401) {
    if (await tryRefresh()) {
      return request<T>(path, {
        ...init,
        body,
        auth,
        retryOn401: false,
        headers,
        method: verb,
      });
    }
  }

  if (!response.ok) {
    let detail = response.statusText;
    let traceId: string | undefined;
    let title: string | undefined;
    try {
      const problem = await response.json();
      detail = problem.detail ?? problem.message ?? detail;
      traceId = problem.traceId;
      title = problem.title;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(response.status, detail, traceId, title);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/**
 * `request` for binary bodies.
 *
 * Kept separate rather than adding a `responseType` flag: the JSON path parses
 * a problem+json error body, and conflating the two makes both harder to read
 * for the sake of one shared line.
 */
export async function requestBlob(path: string, retryOn401 = true): Promise<Blob> {
  const headers = new Headers();
  const token = tokenStore.access;
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${API_BASE}${path}`, { headers });

  if (response.status === 401 && retryOn401 && (await tryRefresh())) {
    return requestBlob(path, false);
  }
  if (!response.ok) {
    throw new ApiError(response.status, `Could not load the file (${response.status}).`);
  }
  return response.blob();
}

/* ------------------------------------------------------------------ auth -- */

export interface Principal {
  id: string;
  email: string;
  name: string;
  initials: string;
  role: "ADMIN" | "ANALYST" | "REVIEWER" | "READ_ONLY";
  status: string;
  authorityLimit: number;
  orgId: string;
}

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: Principal;
  permissions: string[];
}

export const api = {
  /* auth */
  login: (email: string, password: string) =>
    request<AuthResult>("/auth/login", { body: { email, password }, auth: false }),

  register: (payload: {
    email: string;
    password: string;
    displayName: string;
    organisation?: string;
    role?: string;
  }) => request<AuthResult>("/auth/register", { body: payload, auth: false }),

  logout: () => request<void>("/auth/logout", { method: "POST" }),

  me: () => request<{ user: Principal; permissions: string[] }>("/auth/me"),

  /* cases */
  listCases: (params: Record<string, string | string[] | undefined> = {}) =>
    request<CaseSummary[]>(`/cases${qs(params)}`),

  getCase: (id: string) => request<CaseDetail>(`/cases/${id}`),

  createCase: (payload: Record<string, unknown>) =>
    request<CaseDetail>("/cases", { body: payload }),

  updateCase: (id: string, payload: Record<string, unknown>) =>
    request<CaseDetail>(`/cases/${id}`, { method: "PATCH", body: payload }),

  transitionCase: (id: string, to: string, reason?: string) =>
    request<CaseDetail>(`/cases/${id}/transition`, { body: { to, reason } }),

  assignCase: (id: string, assigneeId: string | null) =>
    request<CaseDetail>(`/cases/${id}/assign`, { body: { assigneeId } }),

  archiveCase: (id: string, restore = false) =>
    request<CaseDetail>(`/cases/${id}/archive?restore=${restore}`, { method: "POST" }),

  deleteCase: (id: string) => request<void>(`/cases/${id}`, { method: "DELETE" }),

  decideCase: (id: string, outcome: string, rationale: string) =>
    request<CaseDetail>(`/cases/${id}/decide`, { body: { outcome, rationale } }),

  /* notes, events, coverage */
  listNotes: (caseId: string) => request<CaseNoteDto[]>(`/cases/${caseId}/notes`),
  createNote: (caseId: string, body: string, pinned = false, anchor?: unknown) =>
    request<CaseNoteDto>(`/cases/${caseId}/notes`, { body: { body, pinned, anchor } }),
  deleteNote: (caseId: string, noteId: string) =>
    request<void>(`/cases/${caseId}/notes/${noteId}`, { method: "DELETE" }),

  listEvents: (caseId: string, actorType?: string[]) =>
    request<CaseEvent[]>(`/cases/${caseId}/events${qs({ actorType })}`),

  coverage: (caseId: string) => request<GapDto[]>(`/cases/${caseId}/coverage`),

  /* documents */
  listDocuments: (caseId: string) =>
    request<DocumentRecord[]>(`/cases/${caseId}/documents`),

  uploadDocuments: (caseId: string, files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append("files", file);
    return request<DocumentRecord[]>(`/cases/${caseId}/documents`, {
      method: "POST",
      body: form,
    });
  },

  getDocument: (id: string, includeText = false) =>
    request<DocumentDetailDto>(`/documents/${id}?includeText=${includeText}`),

  getPage: (documentId: string, page: number) =>
    request<PageDto>(`/documents/${documentId}/pages/${page}`),

  listChunks: (documentId: string, page?: number) =>
    request<ChunkDto[]>(`/documents/${documentId}/chunks${qs({ page: page?.toString() })}`),

  /**
   * Fetch a stored original as a Blob, with credentials.
   *
   * The viewer previously pointed `<iframe>` and `<img>` straight at this path.
   * Browsers do not attach Authorization headers to subresource requests, so
   * those loads arrived unauthenticated and the endpoint - correctly - answered
   * 401: the original never rendered at all. The obvious "fix" of putting the
   * access token in the URL would have made it a 401 no longer, at the cost of
   * leaking a bearer credential into history, referrers and access logs.
   *
   * Fetching here keeps the token in a header, where it belongs, and hands the
   * caller a `blob:` URL that the browser will render. Callers must revoke that
   * URL - see `useDocumentBlob`, which owns the lifecycle.
   */
  documentBlob: (id: string) => requestBlob(`/documents/${id}/content`),

  retryDocument: (id: string) =>
    request<DocumentRecord>(`/documents/${id}/retry`, { method: "POST" }),

  reclassifyDocument: (id: string, docClass: string) =>
    request<DocumentRecord>(`/documents/${id}/reclassify?doc_class=${docClass}`, {
      method: "POST",
    }),

  deleteDocument: (id: string) => request<void>(`/documents/${id}`, { method: "DELETE" }),

  /* intelligence */
  listFindings: (caseId: string, status?: string[]) =>
    request<Finding[]>(`/cases/${caseId}/findings${qs({ status })}`),

  acceptFinding: (id: string, note?: string) =>
    request<Finding>(`/findings/${id}/accept`, { body: { note } }),

  rejectFinding: (id: string, note?: string) =>
    request<Finding>(`/findings/${id}/reject`, { body: { note } }),

  listEntities: (caseId: string, entityType?: string[]) =>
    request<EntityDto[]>(`/cases/${caseId}/entities${qs({ entityType })}`),

  listMentions: (entityId: string) =>
    request<MentionDto[]>(`/entities/${entityId}/mentions`),

  listRelationships: (caseId: string) =>
    request<RelationshipDto[]>(`/cases/${caseId}/relationships`),

  listContradictions: (caseId: string) =>
    request<Contradiction[]>(`/cases/${caseId}/contradictions`),

  detectContradictions: (caseId: string) =>
    request<Contradiction[]>(`/cases/${caseId}/contradictions/detect`, { method: "POST" }),

  resolveContradiction: (id: string, resolution: string, note: string) =>
    request<Contradiction>(`/contradictions/${id}/resolve`, {
      body: { resolution, note },
    }),

  caseGraph: (caseId: string) =>
    request<{ nodes: GraphNodeDto[]; edges: GraphEdgeDto[] }>(`/cases/${caseId}/graph`),

  /* search + copilot */
  search: (payload: SearchRequestDto) =>
    request<SearchResponseDto>("/search", { body: payload }),

  ask: (caseId: string, payload: AskRequestDto) =>
    request<AskResponseDto>(`/cases/${caseId}/ask`, { body: payload }),

  askHistory: (caseId: string) =>
    request<AskResponseDto[]>(`/cases/${caseId}/ai-responses`),

  retrievalRecord: (id: string) => request<RetrievalRecordDto>(`/retrieval-records/${id}`),

  /* ops */
  processing: (caseId: string) => request<ProcessingDto>(`/cases/${caseId}/processing`),
  reindexCase: (caseId: string) =>
    request<{ queued: number }>(`/cases/${caseId}/reindex`, { method: "POST" }),
  reviewQueue: () => request<ReviewItemDto[]>("/review"),
  claimReview: (id: string) => request<ReviewItemDto>(`/review/${id}/claim`, { method: "POST" }),
  approveReview: (id: string, note: string) =>
    request<ReviewItemDto>(`/review/${id}/approve?note=${encodeURIComponent(note)}`, {
      method: "POST",
    }),
  returnReview: (id: string, note: string) =>
    request<ReviewItemDto>(`/review/${id}/return?note=${encodeURIComponent(note)}`, {
      method: "POST",
    }),
  health: () => request<HealthDto>("/health/detail"),
  listJobs: (limit = 25) => request<JobDto[]>(`/jobs?limit=${limit}`),
  listUsers: () => request<{ id: string; name: string; initials: string; role: string }[]>("/users"),
  auditLog: () => request<AuditDto[]>("/audit"),
  /**
   * Open a case's live event stream.
   *
   * `EventSource` cannot set headers, so something has to travel in the URL.
   * This used to be the access token, which put a fully-privileged API
   * credential into browser history, `Referer` and every proxy log on the path.
   * Instead we exchange it - over a normal authenticated POST - for a ticket
   * that is valid for 60 seconds, scoped to this one case, and rejected by
   * every other endpoint.
   */
  streamTicket: (caseId: string) =>
    request<{ ticket: string; expiresIn: number }>(
      `/cases/${caseId}/stream-ticket`,
      { method: "POST" },
    ),

  streamUrl: (caseId: string, ticket: string) =>
    `${API_BASE}/cases/${caseId}/stream?ticket=${encodeURIComponent(ticket)}`,

  /* --- phase 3: human decision ------------------------------------------ */

  caseBrief: (caseId: string) => request<CaseBriefDto>(`/cases/${caseId}/brief`),

  recommendation: (caseId: string, refresh = false) =>
    request<RecommendationDto>(
      `/cases/${caseId}/recommendation${refresh ? "?refresh=true" : ""}`,
    ),

  decisions: (caseId: string) =>
    request<ReviewDecisionDto[]>(`/cases/${caseId}/decisions`),

  submitDecision: (caseId: string, payload: DecisionRequestDto) =>
    request<ReviewDecisionDto>(`/cases/${caseId}/decision`, { body: payload }),

  reviewStats: () => request<ReviewStatsDto>("/review/stats"),

  /* --- phase 3: evaluation lab ------------------------------------------ */

  labMetrics: (hours = 24) => request<LabMetricsDto>(`/lab/metrics?hours=${hours}`),

  evalSets: () => request<EvalSetDto[]>("/lab/eval-sets"),
  evalSet: (id: string) => request<EvalSetDto>(`/lab/eval-sets/${id}`),

  experiments: (limit = 25) => request<ExperimentDto[]>(`/experiments?limit=${limit}`),
  experiment: (id: string) => request<ExperimentDto>(`/experiments/${id}`),
  runExperiment: (payload: ExperimentRequestDto) =>
    request<ExperimentDto>("/experiments", { body: payload }),
  compareExperiments: (ids: string[]) =>
    request<ExperimentComparisonDto>("/experiments/compare", { body: ids }),

  /* --- phase 3: observability + audit ----------------------------------- */

  observability: (hours = 24) => request<ObservabilityDto>(`/observability?hours=${hours}`),

  auditTrail: (params: AuditTrailQuery = {}) =>
    request<AuditTrailDto>(
      `/audit/trail${qs(params as Record<string, string | string[] | undefined>)}`,
    ),

  /* --- phase 3: administration ------------------------------------------ */

  adminUsers: () => request<AdminUserDto[]>("/admin/users"),
  createUser: (payload: {
    email: string;
    displayName: string;
    password: string;
    role: string;
    authorityLimit?: number;
  }) => request<AdminUserDto>("/admin/users", { body: payload }),
  updateUser: (id: string, payload: Record<string, unknown>) =>
    request<AdminUserDto>(`/admin/users/${id}`, { method: "PATCH", body: payload }),

  adminRoles: () => request<RoleMatrixDto[]>("/admin/roles"),
  adminPermissions: () =>
    request<{ domains: Record<string, string[]> }>("/admin/permissions"),

  adminTeams: () => request<TeamDto[]>("/admin/teams"),
  createTeam: (payload: { name: string; description?: string }) =>
    request<TeamDto>("/admin/teams", { body: payload }),

  adminPrompts: () => request<PromptVersionDto[]>("/admin/prompts"),
  createPrompt: (payload: {
    key: string;
    version: string;
    body: string;
    notes?: string;
    activate?: boolean;
  }) => request<PromptVersionDto>("/admin/prompts", { body: payload }),
  activatePrompt: (id: string) =>
    request<PromptVersionDto>(`/admin/prompts/${id}/activate`, { method: "POST" }),

  orgSettings: () => request<OrgSettingsDto>("/admin/settings"),
  updateOrgSettings: (payload: Record<string, unknown>) =>
    request<OrgSettingsDto>("/admin/settings", { method: "PATCH", body: payload }),

  retentionPreview: () => request<RetentionPreviewDto>("/admin/retention/preview"),
  adminAudit: () => request<AuditDto[]>("/admin/audit"),

  /* --- phase 3: policy library ------------------------------------------ */

  listPolicies: (activeOnly = false) =>
    request<PolicyDto[]>(`/policies${activeOnly ? "?activeOnly=true" : ""}`),

  uploadPolicy: (file: File, meta: PolicyUploadMeta) => {
    const form = new FormData();
    form.append("file", file);
    for (const [key, value] of Object.entries(meta)) {
      if (value === undefined || value === null) continue;
      form.append(key, Array.isArray(value) ? value.join(",") : String(value));
    }
    return request<PolicyDto>("/policies", { method: "POST", body: form });
  },

  updatePolicy: (id: string, payload: Record<string, unknown>) =>
    request<PolicyDto>(`/policies/${id}`, { method: "PATCH", body: payload }),

  searchPolicies: (query: string, topK = 8) =>
    request<PolicySearchDto>(
      `/policies/search?query=${encodeURIComponent(query)}&topK=${topK}`,
      { method: "POST" },
    ),

  comparePolicy: (caseId: string, topK = 5) =>
    request<PolicyComparisonDto>(`/policies/compare/${caseId}?topK=${topK}`, {
      method: "POST",
    }),
};

function qs(params: Record<string, string | string[] | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) value.forEach((v) => search.append(key, v));
    else search.set(key, value);
  }
  const s = search.toString();
  return s ? `?${s}` : "";
}

/* ------------------------------------------------------------------ dtos -- */

export interface CaseNoteDto {
  id: string;
  caseId: string;
  body: string;
  pinned: boolean;
  author: { id: string; name: string; initials: string; role: string } | null;
  anchor: { documentId: string; documentName: string; page: number } | null;
  createdAt: string;
}

export interface GapDto {
  id: string;
  caseId: string;
  requiredType: string;
  label: string;
  rationale: string;
  status: "OPEN" | "SATISFIED" | "WAIVED";
  requestedAt: string | null;
}

export interface PageDto {
  pageNumber: number;
  widthPt: number | null;
  heightPt: number | null;
  charCount: number;
  ocrUsed: boolean;
  ocrConfidence: number | null;
  textLayerCoverage: number | null;
  hasTables: boolean;
  regions: {
    id: string;
    label: string;
    kind: string;
    bbox: { x: number; y: number; w: number; h: number };
    confidence: number;
  }[];
  text: string;
}

export interface DocumentDetailDto extends DocumentRecord {
  pages: PageDto[];
}

export interface ChunkDto {
  id: string;
  documentId: string;
  pageNumber: number | null;
  ordinal: number;
  content: string;
  tokenCount: number;
  sectionPath: string | null;
  heading: string | null;
  bbox: { x: number; y: number; w: number; h: number } | null;
  strategy: string;
}

export interface EntityDto {
  id: string;
  caseId: string;
  entityType: string;
  value: string;
  normalisedValue: string;
  role: string | null;
  mentionCount: number;
  confidence: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  documentIds: string[];
  crossCaseIds: string[];
}

export interface MentionDto {
  id: string;
  documentId: string;
  documentName: string | null;
  chunkId: string | null;
  pageNumber: number | null;
  surfaceForm: string;
  context: string | null;
  confidence: number;
}

export interface RelationshipDto {
  id: string;
  sourceId: string;
  targetId: string;
  kind: string;
  strength: number;
  evidenceCount: number;
}

export interface GraphNodeDto {
  id: string;
  kind: "document" | "entity" | "finding" | "policy" | "contradiction";
  label: string;
  sublabel?: string;
  weight: number;
  status?: "ok" | "warn" | "critical" | "processing";
  href?: string;
}

export interface GraphEdgeDto {
  id: string;
  from: string;
  to: string;
  kind: string;
  strength: number;
}

export interface SearchRequestDto {
  query: string;
  mode?: "hybrid" | "semantic" | "lexical";
  topK?: number;
  caseId?: string;
  documentIds?: string[];
  policyOnly?: boolean;
  includePolicy?: boolean;
  docClass?: string;
  language?: string;
  threshold?: number;
}

export interface SearchHitDto {
  chunkId: string;
  documentId: string;
  documentName: string;
  page: number | null;
  sectionPath: string | null;
  content: string;
  score: number;
  dense: number;
  lexical: number;
  rank: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
}

export interface SearchResponseDto {
  query: string;
  mode: string;
  threshold: number;
  candidateCount: number;
  returnedCount: number;
  durationMs: number;
  embeddingModel: string;
  results: SearchHitDto[];
}

export type CopilotMode =
  | "ASK_CASE"
  | "ASK_DOCUMENT"
  | "ASK_POLICY"
  | "COMPARE_DOCUMENTS"
  | "FIND_CONTRADICTIONS"
  | "FIND_MISSING_EVIDENCE"
  | "SUMMARIZE_TIMELINE";

export interface AskRequestDto {
  question: string;
  mode?: CopilotMode;
  documentIds?: string[];
  topK?: number;
  retrievalMode?: "hybrid" | "semantic" | "lexical";
}

export interface AnswerCitationDto {
  id: string;
  chunkId: string | null;
  documentId: string;
  documentName: string;
  page: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
  sectionPath?: string | null;
  quote: string;
  relevance: number;
  rank: number | null;
  label?: string;
}

export interface RetrievalTraceRow {
  chunkId: string;
  documentId: string;
  documentName: string;
  page: number | null;
  sectionPath: string | null;
  dense: number;
  lexical: number;
  fused: number;
  score: number;
  rank: number;
  tokens: number;
  preview: string;
}

export interface AskResponseDto {
  id: string;
  mode: string;
  question: string;
  answer: string;
  answerType: "grounded" | "insufficient_evidence" | "refused";
  confidence: number;
  sections: {
    text: string;
    source: string;
    chunkId: string;
    documentId: string;
    documentName?: string;
    page: number;
    relevance: number;
  }[];
  citations: AnswerCitationDto[];
  retrieval: {
    recordId: string | null;
    mode: string;
    query: string;
    /** what was actually searched after question-framing was stripped */
    normalisedQuery?: string;
    candidateCount: number;
    returnedCount: number;
    threshold: number;
    embeddingModel: string;
    durationMs: number;
    trace: RetrievalTraceRow[];
  };
  safety: {
    questionFlags: string[];
    contextFlags: { source: string; flags: string[] }[];
    truncatedContext: boolean;
    contextChars: number;
    clean: boolean;
  };
  generator: string;
  modelId: string;
  durationMs: number;
}

export interface RetrievalRecordDto {
  id: string;
  query: string;
  mode: string;
  filters: Record<string, unknown>;
  topK: number;
  candidateCount: number;
  returnedCount: number;
  threshold: number;
  embeddingModel: string;
  durationMs: number;
  results: RetrievalTraceRow[];
  createdAt: string;
}

export interface ProcessingDto {
  caseId: string;
  documents: {
    id: string;
    filename: string;
    status: string;
    stageIndex: number;
    failureStage: string | null;
    failureCode: string | null;
    failureMessage: string | null;
    retryCount: number;
    pageCount: number | null;
    chunkCount: number;
    ocrUsed: boolean;
    ocrConfidence: number | null;
    job: {
      id: string;
      status: string;
      attempts: number;
      maxAttempts: number;
      progress: number;
      stage: string | null;
      error: string | null;
    } | null;
  }[];
  queue: { queued: number; running: number; failed: number };
}

export interface ReviewItemDto {
  id: string;
  caseId: string;
  caseNumber: string | null;
  caseTitle: string | null;
  reasonCodes: string[];
  headline: string;
  status: string;
  assignedTo: { id: string; name: string; initials: string; role: string } | null;
  slaDueAt: string | null;
  createdAt: string;
}

export interface HealthDto {
  services: {
    id: string;
    name: string;
    status: "OPERATIONAL" | "DEGRADED" | "DOWN";
    latencyMs: number;
    detail: string;
  }[];
  queueDepth: number;
  workers: { active: number; total: number };
  documentsByStatus: Record<string, number>;
  extractionFailureRate: number;
  chunkCount: number;
  embeddingModel: string;
  embeddingDim: number;
  ocrAvailable: boolean;
  ocrConfidenceBuckets: { bucket: string; count: number }[];
  thresholds: { tauAuto: number; tauReview: number; tauRetrieval: number };
}

export interface JobDto {
  id: string;
  task: string;
  queue: string;
  targetType: string | null;
  targetId: string | null;
  status: string;
  attempts: number;
  maxAttempts: number;
  progress: number;
  stage: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface AuditDto {
  id: string;
  action: string;
  actorLabel: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: string;
  ipAddress: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

/* ------------------------------------------------------- phase 3 : dtos -- */

/** A single signed contributor to a recommendation. The UI never shows the
 *  action without these: a verdict with no drivers is exactly the opaque score
 *  this product is meant to avoid. */
export interface RecommendationDriverDto {
  key: string;
  label: string;
  detail: string;
  /** signed: positive pushes toward denial or escalation, negative toward
   *  approval. The UI derives the RISK/SUPPORT badge from this sign rather
   *  than the server sending a second, redundant field that could disagree. */
  weight: number;
  evidenceCount: number;
}

export interface RecommendationEvidenceDto {
  citationId: string;
  chunkId: string | null;
  documentId: string;
  documentName: string;
  page: number;
  quote: string;
  relevance: number;
}

export type RecommendedAction =
  | "APPROVE"
  | "PARTIALLY_APPROVE"
  | "DENY"
  | "REQUEST_EVIDENCE"
  | "REFER";

export interface RecommendationDto {
  id: string;
  caseId: string;
  action: RecommendedAction;
  headline: string;
  rationale: string;
  confidence: number;
  drivers: RecommendationDriverDto[];
  evidence: RecommendationEvidenceDto[];
  suggestedValue: number | null;
  modelId: string;
  promptVersion: string;
  status: string;
  generatedAt: string;
}

export type DecisionKind = "APPROVE" | "MODIFY" | "REJECT" | "REQUEST_EVIDENCE";

/** Derived server-side from the recommendation and the decision - never sent
 *  by the client, because an override rate is only meaningful if it cannot be
 *  self-reported. */
export type Agreement = "ACCEPTED" | "MODIFIED" | "OVERTURNED";

export interface DecisionRequestDto {
  decision: DecisionKind;
  finalAction?: RecommendedAction;
  finalValue?: number | null;
  note: string;
  requestedEvidence?: string[];
  inspectedCitations?: string[];
  durationSeconds?: number;
}

export interface ReviewDecisionDto {
  id: string;
  caseId: string;
  decision: DecisionKind;
  finalAction: RecommendedAction;
  agreement: Agreement;
  finalValue: number | null;
  note: string;
  requestedEvidence: string[];
  inspectedCitations: string[];
  reviewer: { id: string; name: string; initials: string; role: string } | null;
  decidedAt: string;
  durationSeconds: number | null;
  recommendationId: string | null;
}

export interface ReviewStatsDto {
  total: number;
  available: boolean;
  reason?: string;
  byAgreement?: Record<string, number>;
  acceptanceRate?: number;
  overrideRate?: number;
  medianReviewSeconds?: number | null;
}

/* --- evaluation --------------------------------------------------------- */

/** The honesty contract for every number in the lab: a metric that could not be
 *  computed carries `available: false` and the reason, never a zero. */
export interface MetricDto {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  available: boolean;
  reason: string | null;
  sampleSize: number | null;
  gate: number | null;
  higherIsBetter: boolean;
  description?: string;
}

export interface LabMetricsDto {
  windowHours: number;
  generatedAt: string;
  groups: {
    document: MetricDto[];
    retrieval: MetricDto[];
    rag: MetricDto[];
    system: MetricDto[];
    cost: MetricDto[];
  };
  note: string;
}

export interface EvalItemDto {
  id: string;
  question: string;
  goldDocuments: string[];
  goldPhrases: string[];
  expectRefusal: boolean;
  category: string | null;
  notes: string | null;
}

export interface EvalSetDto {
  id: string;
  name: string;
  description: string | null;
  caseId: string | null;
  isDefault: boolean;
  itemCount: number;
  items: EvalItemDto[];
}

export interface ExperimentConfigDto {
  chunkStrategy?: string | null;
  embeddingProvider?: string | null;
  retrievalMode?: "hybrid" | "semantic" | "lexical";
  topK?: number;
  rerank?: boolean;
  threshold?: number | null;
  promptVersion?: string | null;
}

export interface ExperimentRequestDto {
  name: string;
  evalSetId?: string | null;
  caseId?: string | null;
  config?: ExperimentConfigDto;
}

export interface ExperimentResultRowDto {
  question: string;
  goldDocuments: string[];
  retrievedDocuments: string[];
  ranks: number[];
  reciprocalRank: number;
  hit: boolean;
  precisionAtK: number;
  recallAtK: number;
  answerType: string;
  citationCorrect: boolean;
  faithful: boolean;
  phraseHit: boolean;
  expectedRefusal: boolean;
  behavedCorrectly: boolean;
  retrievalMs: number;
  answerMs: number;
}

export interface ExperimentDto {
  id: string;
  name: string;
  evalSetId: string | null;
  config: ExperimentConfigDto & Record<string, unknown>;
  status: "SUCCEEDED" | "FAILED" | "RUNNING";
  metrics: Record<string, MetricDto>;
  results: ExperimentResultRowDto[];
  itemCount: number;
  durationMs: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface ExperimentComparisonDto {
  experiments: {
    id: string;
    name: string;
    config: Record<string, unknown>;
    status: string;
    itemCount: number;
    durationMs: number;
  }[];
  comparable: {
    key: string;
    label: string;
    unit: string;
    higherIsBetter: boolean;
    /** experiment id -> value */
    values: Record<string, number | null>;
    /** present only when the runs disagree on the metric's own label - e.g.
     *  Recall@8 against Recall@3 - so a column is never printed under a
     *  parameter it did not measure at */
    labels: Record<string, string> | null;
  }[];
  /** metrics missing from at least one run, listed rather than read as zero */
  incomparable: string[];
}

/* --- observability + audit ---------------------------------------------- */

export interface ObservabilityDto {
  windowHours: number;
  system: MetricDto[];
  routes: { route: string; count: number; avgMs: number; maxMs: number; errors: number }[];
  queue: {
    queued: number;
    running: number;
    failed: number;
    succeeded?: number;
    recentFailures: {
      id: string;
      task: string;
      targetId: string | null;
      attempts: number;
      error: string;
      createdAt: string;
    }[];
  };
  worker: { running: number; queued: number; failed: number; lastClaimAt: string | null };
  documents: { byStatus: Record<string, number>; total: number; ocrFailures: number };
  embeddings: {
    chunksTotal: number;
    chunksEmbedded: number;
    coverage: number | null;
    model: string;
    dimensions: number;
  };
  storage: {
    documentBytes: number;
    fileCount: number;
    databaseBytes: number | null;
    available: boolean;
  };
  database: { dialect: string; vectorIndex: string; reachable: boolean };
  ocr: { available: boolean; engine: string | null };
}

export interface AuditTrailQuery {
  actor?: string;
  caseId?: string;
  action?: string;
  sourceType?: string[];
  since?: string;
  until?: string;
  limit?: string;
  offset?: string;
}

export interface AuditEntryDto {
  id: string;
  origin: "CASE" | "SECURITY";
  at: string;
  action: string;
  actorType: "USER" | "SYSTEM" | "AI" | null;
  actorId: string | null;
  actorLabel: string | null;
  caseId: string | null;
  caseNumber: string | null;
  subjectType: string | null;
  subjectId: string | null;
  summary: string;
  detail: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  meta: Record<string, unknown>;
  seq: number | null;
}

export interface AuditTrailDto {
  total: number;
  limit: number;
  offset: number;
  entries: AuditEntryDto[];
  filters: { actions: string[]; actorTypes: string[]; origins: string[] };
  integrity: string;
}

/* --- administration ----------------------------------------------------- */

export interface AdminUserDto {
  id: string;
  email: string;
  name: string;
  initials: string;
  role: string;
  status: string;
  isActive: boolean;
  authorityLimit: number;
  lastLoginAt: string | null;
  createdAt: string;
  teams: string[];
}

export interface RoleMatrixDto {
  role: string;
  permissions: string[];
  count: number;
}

export interface TeamDto {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  members: { id: string; name: string; initials: string; role: string }[];
}

export interface PromptVersionDto {
  id: string;
  key: string;
  version: string;
  body: string;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface OrgSettingsDto {
  organisation: { id: string; name: string; region: string | null } | null;
  riskWeights: Record<string, number>;
  riskWeightDefaults: Record<string, number>;
  thresholds: { tauAuto: number; tauReview: number; tauRetrieval: number };
  retentionDays: number;
  ingestion: {
    chunkStrategy: string;
    chunkTargetTokens: number;
    chunkMaxTokens: number;
    chunkOverlapTokens: number;
    textLayerFloor: number;
    ocrConfidenceFloor: number;
    ocrEngine: string;
  };
  models: {
    embeddingProvider: string;
    embeddingModel: string;
    embeddingDim: number;
    generatorProvider: string;
    generatorModel: string;
    retrievalTopK: number;
    maxContextChars: number;
  };
  note: string;
}

export interface RetentionPreviewDto {
  retentionDays: number;
  cutoff: string;
  eligibleCases: { id: string; caseNumber: string; decidedAt: string | null }[];
  eligibleCaseCount: number;
  documentCount: number;
  policy: string;
  /** literal false - this endpoint previews, it never deletes */
  executed: false;
}

/* --- policy library ----------------------------------------------------- */

export interface PolicyDto {
  id: string;
  policyKey: string;
  title: string;
  version: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  tags: string[];
  jurisdiction: string | null;
  isActive: boolean;
  documentId: string | null;
  status: string | null;
  chunkCount: number;
  pageCount: number | null;
  embedded: boolean;
  failureCode: string | null;
  createdAt: string;
}

export interface PolicyUploadMeta {
  policyKey: string;
  title: string;
  version: string;
  jurisdiction?: string;
  tags?: string[];
  effectiveFrom?: string;
  [key: string]: string | string[] | undefined;
}

/** One retrieved policy clause. Search and case-comparison return this same
 *  shape, so the UI renders both through one component. */
export interface PolicyClauseDto {
  chunkId: string;
  documentId: string;
  documentName: string;
  page: number | null;
  sectionPath: string | null;
  excerpt: string;
  score: number;
  rank: number;
  policyKey: string | null;
  version: string | null;
  title: string | null;
  isActive: boolean | null;
}

export interface PolicySearchDto {
  query?: string;
  normalisedQuery?: string;
  candidateCount: number;
  threshold?: number;
  durationMs?: number;
  results: PolicyClauseDto[];
  note?: string;
}

export interface PolicyComparisonDto {
  caseId: string;
  comparisons: {
    subjectType: "contradiction" | "gap" | "case";
    subjectId: string;
    probe: string;
    clauses: PolicyClauseDto[];
  }[];
  note?: string;
}


/* ------------------------------------------------------- case brief : dto -- */

export interface BriefCitationDto {
  documentId: string;
  documentName: string;
  page: number;
  quote: string;
}

/** A section always renders: when `items` is empty, `empty` explains why.
 *  An absent conflict is information; a vanished section is not. */
export interface BriefSectionDto {
  key: string;
  title: string;
  empty: string;
  items: Record<string, unknown>[];
}

export interface CaseBriefDto {
  caseId: string;
  caseNumber: string;
  generatedAt: string;
  overview: {
    title: string;
    caseType: string;
    state: string;
    priority: string;
    claimant: string | null;
    claimValue: number | null;
    currency: string | null;
    policyNumber: string | null;
    openedAt: string | null;
    documentsTotal: number;
    documentsReady: number;
    documentsFailed: number;
    riskScore: number | null;
    riskBand: string | null;
  };
  sections: BriefSectionDto[];
  provenance: string;
}
