# 10 — AI / RAG Architecture

Phase 2 implementation target. Designed now because the UI's contract with the AI layer
(confidence, citations, refusal) is already enforced in Phase 1 component props.

## 1. Retrieval

**Hybrid, always.** Dense-only retrieval fails on the exact tokens that matter in this domain:
policy numbers, VINs, invoice numbers, clause references.

```
query
  +-- dense:   embed(query) -> pgvector cosine top 50
  +-- lexical: websearch_to_tsquery -> ts_rank_cd top 50
        |
   reciprocal rank fusion (k = 60)
        |
   cross-encoder rerank -> top 8
        |
   threshold filter (relevance >= tau_retrieval = 0.35)
        |
   context assembly (dedupe by section_path, cap 6k tokens, keep bbox + doc metadata)
```

**Scoped by default.** Retrieval is filtered to the current case, plus the policy corpus the case's
policy schedule resolves to. Cross-case retrieval requires an explicit permission and is logged —
leaking evidence between claimants is the worst incident this product could have.

**Empty-result path is a product state.** If nothing clears the threshold, the answer type is
`insufficient_evidence`; the UI renders a distinct "no grounded answer available" panel with a
suggested action ("request the assessor report"), never a hedged paragraph.

## 2. Embeddings

| Decision | Choice | Reason |
| --- | --- | --- |
| Model | 1024-dim general text embedding, per-tenant pinned | dimension recorded per chunk so upgrades are additive |
| Granularity | chunk-level, plus a document-level centroid | centroid powers "which document is this about" without scanning chunks |
| Storage | `pgvector`, ivfflat → HNSW past ~2 M chunks | one datastore; no separate vector DB to operate or keep consistent |
| Upgrade path | `embedding_model_version` column; dual-write, backfill, cut over | old citations stay valid because text and bbox are untouched |

Rejecting a dedicated vector database is a deliberate call: the corpus is naturally partitioned by
case, queries are always filtered by `case_id`, and consistency with case state matters more than
raw ANN throughput.

## 3. Generation

Two generation surfaces, both grounded, both streaming.

### a) Case brief (`POST /cases/{id}/summarise`)

Map-reduce over accepted findings and top chunks:

```
per-document extractive pass -> per-document mini-brief (with chunk ids)
        |
reduce -> case brief, sections: what happened / evidence status /
          discrepancies / policy position / recommended action
        |
citation binding pass: every sentence must map to >= 1 chunk id, or it is dropped
```

The citation binding pass is not a prompt instruction — it is a **post-generation filter**. A
sentence whose claim cannot be aligned to a retrieved chunk (via NLI entailment above threshold)
is removed before the brief is stored. Prompt-level "please cite" is not a control.

### b) Copilot (`POST /cases/{id}/ask`)

Streams tokens, then a terminal `citations` frame. The UI does not render the answer as final
until the citations frame arrives; a stream that ends without citations renders as an error, not
as an answer.

## 4. Contradiction detection

Three complementary detectors, because they catch different things:

| Detector | Method | Catches |
| --- | --- | --- |
| **Structured** | compare normalised extracted fields of the same `category` across documents | odometer 41,200 vs 63,880; two different incident dates |
| **Temporal** | build an event timeline, check ordering constraints | repair invoiced before the incident date |
| **Semantic** | pairwise NLI over assertion sentences from different documents | witness says "raining"; claim form says "clear and dry" |

Each contradiction stores both sides with citations, a severity, and a `kind`. Severity is
derived from whether the conflicting field is *material to the outcome* — an address typo is `LOW`,
a date-of-loss conflict is `HIGH`.

## 5. Confidence model

Confidence is not a raw model logprob. It is composed:

```
confidence = w1 * model_self_score
           + w2 * retrieval_support      (mean relevance of supporting chunks)
           + w3 * source_quality         (ocr_confidence of the source region)
           + w4 * corroboration          (independent documents agreeing)
           - penalty(contradiction_present)
```

Calibrated on a labelled set with reliability diagrams; the target is expected calibration error
below 0.05, because the whole escalation policy depends on the number meaning what it says.

## 6. Evaluation harness

Offline, versioned, run in CI on every prompt or model change. This is what the landing page's
"evaluation preview" section reports.

| Metric | Definition | Gate |
| --- | --- | --- |
| **Groundedness** | % of generated sentences entailed by their cited chunk | ≥ 0.95 |
| **Citation precision** | % of citations that actually support the claim | ≥ 0.93 |
| **Citation recall** | % of claims that carry a sufficient citation | ≥ 0.90 |
| **Retrieval hit@8** | gold chunk present in the top 8 | ≥ 0.92 |
| **Extraction F1** | per-field, macro-averaged | ≥ 0.88 |
| **Contradiction recall** | seeded contradictions detected | ≥ 0.85 |
| **False escalation rate** | cases escalated that a human deemed routine | ≤ 0.15 |
| **ECE** | expected calibration error of `confidence` | ≤ 0.05 |

A regression on groundedness or citation precision blocks the release. Speed regressions do not.

## 7. Safety and cost controls

- **Prompt injection**: document text is untrusted input. It is wrapped in delimiters, never
  concatenated into the instruction block, and the model has no tools during summarisation.
  Instructions found *inside* evidence are treated as content to report, not commands to follow.
- **PII**: entity types flagged sensitive are masked before leaving the tenant boundary when the
  configured provider is external; masking is reversible only inside the tenant.
- **Cost**: per-case token budget, per-org monthly cap, aggressive caching of document-level
  mini-briefs (they change only when the document changes), and small-model routing for
  classification.
- **Determinism for audit**: `model_id` and `prompt_version` are stored on every finding, so a
  decision from eight months ago can be explained with the exact configuration that produced it.
