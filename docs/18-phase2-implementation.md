# 18 — Phase 2 Implementation Notes

What was actually built, what it does, and where it departs from the Phase 1
design — including the places the design turned out to be wrong.

---

## 1. Persistence: dual dialect, one codebase

PostgreSQL + pgvector is the production target. SQLite is a first-class
supported dialect so the entire stack runs, seeds and tests with no database
server. The application layer never branches on dialect; three
`TypeDecorator`s absorb the difference (`api/app/db/types.py`):

| Concern | PostgreSQL | SQLite |
| --- | --- | --- |
| Primary keys | `uuid` (UUIDv7, time-ordered) | 36-char string |
| JSON columns | `jsonb` | `json` |
| Embeddings | `vector(384)` + ivfflat index | JSON array, brute-force cosine |
| Full text | `tsvector` GIN index | in-process BM25-lite |
| Ledger immutability | `REVOKE` + trigger | application-level only |

The dialect-specific objects (ivfflat, GIN, the append-only trigger) live in a
second migration that no-ops on SQLite (`alembic/versions/b100_*`).

**Honest limitation:** on SQLite, similarity is computed in Python over every
candidate chunk. That is correct but O(n); it is fine for a case-scoped corpus
(hundreds of chunks) and wrong for a corpus-wide scan. Retrieval is always
case-scoped, so this holds — but it is a reason to run Postgres for anything
real.

## 2. Ingestion pipeline

Nine named stages, each advancing `document.status` and writing a ledger event:

```
UPLOAD → VALIDATION → OCR → PARSING → CHUNKING → EMBEDDINGS
       → RETRIEVAL → ANALYSIS → REVIEW
```

- **Type detection** reads magic bytes, never the extension. A PDF renamed
  `.txt` is still processed as a PDF; a `.pdf` containing an executable is
  rejected.
- **Extraction** is PyMuPDF for PDF, `python-docx` for DOCX, RFC-822 parsing for
  email, charset-normalizer for text, OCR for images.
- **OCR is conditional**: it runs only when `text_layer_coverage < 0.05`.
  Running OCR over a born-digital PDF would discard exact text and reintroduce
  character errors.
- **OCR is optional**: the engine resolves at runtime (Tesseract → RapidOCR →
  none). With no backend, a scanned document fails with `OCR_UNAVAILABLE`
  rather than silently producing empty text.
- **Quality floor**: mean page confidence below 0.55 fails with
  `OCR_LOW_QUALITY` rather than indexing unreliable text.

Failure codes are stable and surfaced verbatim in the UI:
`ENCRYPTED_PDF`, `CORRUPT_FILE`, `UNSUPPORTED_TYPE`, `PAGE_LIMIT`,
`OCR_UNAVAILABLE`, `OCR_LOW_QUALITY`, `NO_TEXT_EXTRACTED`, `NO_CHUNKS`,
`EMBED_FAILED`, `FILE_MISSING`.

## 3. Chunking

Two configurable strategies (`ECI_CHUNK_STRATEGY`):

- **`structure`** (default) — headings and numbered clauses are hard
  boundaries; table rows are never split; each chunk keeps its page number,
  section path and the bbox union of its source blocks.
- **`fixed`** — sliding window with overlap, retained as a baseline.

A bug the tests caught: the clause regex did not match the extremely common
`1. HEADING` form (trailing dot). Numbered sections in policy documents were
producing one chunk per page, so every citation pointed at a whole page. Fixed,
and the heading-flush floor is now absolute rather than a fraction of the target
size, so short structured documents still split per section.

## 4. Embeddings

Pluggable provider behind one interface. The default is **local, offline and
dependency-free**: feature hashing over word, bigram and character-4-gram
features, signed and L2-normalised onto 384 dimensions.

Being precise about what that buys: it captures lexical and morphological
similarity, not deep paraphrase. Two deliberate properties matter for this
domain:

- Identifier formatting is normalised into a shared feature, so `MV-771254` and
  `MV771254` cosine at **0.87** while a different identifier sits at **0.32**.
  The first attempt at this made things *worse* — boosting the raw token
  amplified the difference between the two spellings rather than collapsing it.
- Identifier tokens are weighted 3× ordinary prose, because in this domain the
  policy number is the decisive token.

`ECI_EMBEDDING_PROVIDER=openai` swaps in a hosted model; nothing above the
module changes.

## 5. Retrieval — and a correction to the Phase 1 design

Hybrid: dense cosine + BM25-lite lexical, fused by reciprocal rank, reranked by
query-term coverage. Two design errors surfaced during implementation:

**(a) RRF cannot produce the score.** Phase 1 assumed a single fused score.
Normalising RRF by the pool maximum hands the best-of-a-bad-pool candidate ~0.65
regardless of absolute quality, which makes `tau_retrieval` meaningless — a case
with no relevant evidence would still produce a confident answer. RRF now decides
the **order**; the emitted **score** is absolute and calibrated independently of
the pool, and the threshold applies to that.

**(b) A weighted average is the wrong combiner.** `0.6·dense + 0.4·lexical` means
hybrid can never score above dense alone whenever lexical is the weaker channel —
the opposite of what hybrid retrieval is for. The channels now combine as a
probabilistic union, `1 − (1−dense)(1−lexical)`, so two independent signals
reinforce. Measured: hybrid **0.466** vs dense **0.274** on an identifier query.

**(c) The threshold had to be recalibrated.** `tau_retrieval = 0.35` was
specified for a trained dense model. Measured against this scorer, relevant
passages land at 0.38–0.79 and irrelevant ones at 0.03–0.12, so the default is
now **0.25**. `tests/api/test_retrieval_quality.py` asserts the separation
property rather than the constant, so it survives recalibration.

**(d) Query rewriting.** Natural-language questions carry interrogative framing
that dilutes both channels — a question is phrased nothing like the passage that
answers it. Stripping it is standard practice and matters more here than with a
trained model, which learns query/passage asymmetry during training.

## 6. Copilot

Seven bounded modes, each with its own retrieval shape and answer contract:
`ASK_CASE`, `ASK_DOCUMENT`, `ASK_POLICY`, `COMPARE_DOCUMENTS`,
`FIND_CONTRADICTIONS`, `FIND_MISSING_EVIDENCE`, `SUMMARIZE_TIMELINE`.

**Generation is extractive by default.** Every sentence is lifted verbatim from
a retrieved chunk. This is a deliberate choice, not a placeholder:

- the product runs with zero API keys,
- tests are deterministic,
- the grounding guarantee becomes structural rather than promised.

`ECI_GENERATOR_PROVIDER=anthropic` (with a key) routes through an LLM instead.
Both paths pass through the identical citation-binding filter.

**Citation binding is a post-generation filter, not a prompt instruction.** A
sentence survives only if it is verbatim-contained in its cited chunk, or clears
75% lexical entailment *and* every number in it appears in the source. A prompt
saying "please cite" is a request; this is a control.

**Refusal is a first-class answer type.** If nothing clears the threshold, or if
every generated sentence fails binding, the response is
`answer_type = "insufficient_evidence"` with zero citations and zero confidence.

**Confidence is composed**, not a model score:
`0.55·retrieval_support + 0.25·corroboration_across_documents + 0.20·coverage`,
penalised for truncated context and injection flags.

## 7. Safety

- Document text is wrapped in `<evidence source='S1'>` delimiters and never
  concatenated into the instruction block.
- Instruction-like spans inside evidence are **neutralised, not deleted** —
  rewritten as `[quoted-from-document: …]` so an investigator can still see that
  a document tried it, and flagged on the response.
- Hard injection patterns in the *user's own question* are refused with 422.
- Context is capped at 12k characters with explicit truncation reporting.

## 8. Background processing

A **database-backed job queue** rather than Redis/Celery. Rationale: it keeps
local development to two processes with no broker, while still providing real
async processing, bounded retries with exponential backoff, attempt tracking and
a visible terminal failure state. Claiming uses a conditional `UPDATE ... WHERE
status='QUEUED'`, so two workers can never take the same job; stale locks are
reclaimed after 300 s.

Live updates reach the UI over **SSE**, with a polling fallback while any
document is in flight — a dropped stream must not leave the pipeline visual
silently stalled.

## 9. Frontend integration

The Phase 1 repository-shaped mock layer was deleted outright; `src/lib/api.ts`
has the same function names and return shapes. Notable changes:

- The product shell moved from Server Components to client rendering, because
  the session is a bearer token. `RequireAuth` resolves the principal before any
  protected view renders.
- One `CaseDataProvider` fetches the case aggregate once and shares it across
  the shell and all six tabs; SSE patches the same state.
- Capability gating (`useCan`, `<Can>`) hides or disables actions the role lacks
  — and **disabled controls state their reason**.
- The document viewer renders the *real stored file* (browser PDF viewer for
  PDFs, `<img>` for images, extracted text otherwise), with chunks, layout
  regions and extraction telemetry alongside.

A real bug found by refusing to guess at an error: the API client never set a
method, so every call with a body issued a `GET` with a body and threw. The
login page had been reporting "could not reach the API", which was a plausible
*assumption* and completely wrong. The catch now reports what actually happened.

## 10. Known limitations

| Limitation | Consequence | Path |
| --- | --- | --- |
| Local embedder is lexical, not semantic | Paraphrased questions retrieve worse than keyword ones | Set `ECI_EMBEDDING_PROVIDER=openai` |
| Extractive generator concatenates source sentences | Answers read as assembled quotes, not prose | Set `ECI_GENERATOR_PROVIDER=anthropic` |
| Semantic contradiction detection is lexical polarity, not NLI | Misses paraphrased conflicts; reports MEDIUM not HIGH | Cross-encoder NLI model |
| SQLite similarity is O(n) in Python | Fine case-scoped, wrong corpus-wide | Run PostgreSQL + pgvector |
| No virus scanning | `QUARANTINED` state exists but nothing sets it | ClamAV in the ingestion path |
| DOCX pagination is approximated at ~3000 chars | Citation page numbers are indicative for DOCX | Render via LibreOffice → PDF |
| Person/org extraction is heuristic | Lower recall than a trained NER model; reported at 0.62–0.70 confidence | spaCy or a transformer NER |
| No refresh-token revocation list | A stolen access token is valid until expiry (15 min) | Redis denylist keyed by `jti` |
| Docker Compose is written but unverified | No Docker daemon was available in the build environment | `docker compose up` on a host with Docker |
