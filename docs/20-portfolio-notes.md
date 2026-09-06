# 20 — Portfolio notes

Everything needed to present this project: a plain-language summary, CV bullets,
interview talking points, a demo walkthrough, and the list of concepts to be able
to defend.

---

## 1 · Plain-language summary

> **TRACE — Evidence Intelligence Platform** — a decision-support system for
> investigators working regulated case files.
>
> An investigator opens a case and uploads the evidence: claim forms, scanned
> police reports, repair invoices, policy documents, email threads. The platform
> reads them — including running OCR on the scans — extracts the facts, and
> flags where documents contradict each other. It answers questions about the
> case with citations back to the exact page, and refuses to answer when the
> evidence does not support one.
>
> It then proposes an action with its reasons — not a score — and a human
> reviewer agrees or overrides it. Every step is recorded in an append-only
> audit trail.
>
> The part I would point at first is that the system measures itself honestly:
> it grades its own retrieval and answer quality against a labelled set, and
> when a number cannot be computed it says so instead of showing zero.

**One line:** a full-stack AI system that turns investigation documents into
cited, auditable, human-reviewed decisions — and measures how well it does it.

---

## 2 · CV bullets

Pick two or three. Each is defensible from the code.

> **TRACE — Evidence Intelligence Platform** — full-stack document-intelligence
> and RAG system (FastAPI · PostgreSQL/pgvector · Next.js 15 · TypeScript)

- Built an end-to-end document pipeline — type detection from magic bytes,
  extraction, conditional OCR, structure-aware chunking, embedding and hybrid
  vector search — processing PDFs, scans, DOCX and email with named failure
  codes and per-stage telemetry; **409 tests against a real database and the
  real pipeline, no mocks.**
- Designed a RAG layer where **grounding is structural rather than prompted**: a
  post-generation filter drops any sentence not traceable to its cited chunk, so
  the system refuses instead of hallucinating. Built the evaluation harness that
  measures it — Recall@K, MRR, citation correctness, faithfulness — and used it
  to A/B retrieval configurations against a labelled set.
- Implemented a human-in-the-loop review workflow where the AI's recommendation
  carries **signed, evidence-linked drivers** and the reviewer's agreement is
  derived server-side, making the override rate a metric that cannot be
  self-reported; every action lands in an append-only audit ledger with
  role-based access control enforced at three layers.

**Shorter, if you need one line:**

- Full-stack AI platform (FastAPI, PostgreSQL/pgvector, Next.js) for regulated
  investigations: hybrid retrieval with structural citation binding, a
  self-measuring evaluation harness with honest unavailable-metric handling, and
  a human review workflow with a full audit trail. 409 tests, no mocks.

---

## 3 · Interview talking points

Five stories. Each has a decision, a reason, a rejected alternative, and — where
it exists — a measurement.

### 3.1 "How do you stop it hallucinating?"

Not with a prompt. Prompts are requests; this needed a property.

After generation, every sentence must be verbatim-contained in the chunk it
cites, or ≥75% lexically entailed by it, and the numbers in it must be a subset
of the numbers in the source. Sentences that fail are dropped. If none survive,
the answer becomes an explicit `insufficient_evidence` refusal rather than a
hedged paragraph.

The number check exists because a sentence that copies the source but changes
£16,880 to £18,400 passes lexical overlap comfortably. In a claims context that
is the single most damaging thing the system could get wrong.

The result is that the guarantee does not depend on which model generated the
text — it holds for the local extractive generator and for a hosted model.

**Follow-up they may ask: "Doesn't that make the answers stilted?"** Yes,
somewhat, with the extractive generator. That is the trade I chose: verifiable
over fluent, in a domain where an uncited sentence is worse than an ugly one.

---

### 3.2 "How do you know the retrieval is any good?"

There is an evaluation set with ten graded questions over the seeded case —
policy lookups, extractions, an identifier, a contradiction probe, and two
questions the evidence cannot answer, which are graded on whether the system
correctly refuses.

Gold labels reference **documents, not chunks**, deliberately: chunk ids change
when the chunking strategy changes, and comparing chunking strategies is the main
thing you want an evaluation set for.

A real A/B from it:

| | k=8, rerank on | k=3, rerank off |
| --- | --- | --- |
| Recall@K | 0.938 | 0.812 |
| MRR | 0.823 | 0.812 |
| Citation correctness | 1.000 | 0.875 |

**And the honest caveat, which I would volunteer:** ten questions over one case
demonstrates the harness. It does not support a claim about production quality.
That needs a larger multi-case set with inter-annotator agreement, and it is the
first item on the future-work list.

---

### 3.3 "Tell me about a bug you found that changed your understanding."

The contradiction detector produced nine results on a case where a human would
raise three. Two were nonsense: an "invoice number disagrees" between `olved` and
`Invoice`, and a "claimant identity disagrees" between a person's name and a
company's.

Seven bugs underneath, five of them in entity extraction rather than in the
detector — an unanchored regex matching a substring, one entity type swallowing
another's prefix, a person pattern matching an organisation, and a measurement
capture group that took "41,200" without "miles", which means it can no longer be
recognised as an odometer reading at all.

But the one that changed how I thought about the problem was this: every date in
a document was being classified as *the incident date*, so a claim form's
signature date contradicted its own date of loss. **Two documents disagreeing
about "a date" is not a contradiction. Two documents disagreeing about the same
fact is.** Fixing that meant classifying dates from their surrounding context and
only comparing within a shared fact category.

Nine became two, and both survivors are real: the odometer gap and the incident
location.

The counter-intuitive detail: one threshold went *down*. A minimum-confidence
filter at 0.75 was suppressing the genuine location conflict at 0.58. The
precision came from better typing, not from a higher bar — raising the bar was
hiding a true positive while leaving the false ones untouched.

---

### 3.4 "What does 'honest metrics' actually mean in code?"

Every metric is a `MetricValue` with an `available` flag and, when false, a
`reason`. The value is `None`, and the UI renders an explicit absence with the
reason attached.

A dashboard showing 0.00 for an uncomputed metric is lying in the most expensive
direction — it looks like a catastrophic score. "No retrieval has been executed
in the last 24 hours" is the truth and is actionable.

The clearest case is cost. With local providers, tokens are counted exactly and
cost is reported *unavailable*, because there is no per-token price to multiply
by. Showing $0.00 would imply measured zero spend.

**This principle also caught two live bugs.** Reviewing the running dashboard, I
noticed the cost group said "no model call recorded" while the latency group
showed one AI call — the token-recording function existed, was correct, and was
never called. And two metrics both called "retrieval latency" disagreed because
one measured the engine and the other measured the `/search` endpoint, which no
traffic had hit. Both are fixed; the second by renaming, because two metrics that
disagree are fine and two that disagree while sharing a name are a bug.

---

### 3.5 "How is the human kept genuinely in the loop?"

Three mechanisms, and the third is the one I would emphasise.

**The recommendation is never a bare verdict.** It carries signed drivers — an
unresolved high-severity contradiction at +0.45, outstanding evidence at +0.30,
corroboration at −0.25 — and applies an explicit action ladder rather than
thresholding an opaque score. Each driver names the signal it came from and links
to the evidence behind it.

**Opening a citation is recorded.** Ticking one during review is stored with the
decision, so an audit can distinguish a checked approval from a rubber stamp. The
UI states plainly when nothing was inspected rather than hiding it.

**Agreement is derived server-side.** The client sends the decision and the final
action; the server compares that action against the recommendation it stored and
computes `ACCEPTED`, `MODIFIED` or `OVERTURNED`. The override rate is the single
most useful signal about whether the recommendation is trusted, and it would be
worthless the first time anyone wanted the number to look better. There is a test
whose only purpose is to submit an override labelled as agreement and confirm the
server records it as an override.

---

## 4 · Architecture, explained in ninety seconds

Three layers, with a deliberate one-way boundary.

**Ingestion** turns bytes into retrievable, provenanced text: sniff the type from
magic bytes, extract, run OCR only when the page's text layer is under 5%
coverage, detect structure, chunk, embed, index. Every stage records its outcome;
failures are named codes, not stack traces.

**Intelligence** reads that index and produces *proposals*: retrieved chunks,
grounded answers, extracted findings, detected contradictions, a recommended
action. It has no write access to case state — that is the boundary. A model can
propose a finding; it cannot accept one.

**Services** own the writes. Every state change goes through an append-only
ledger with the actor recorded, and `UPDATE`/`DELETE` on that ledger are revoked
at the database role level on PostgreSQL.

Underneath, one PostgreSQL database with pgvector, and a background worker
claiming jobs from a table with a conditional `UPDATE`. No broker: at this scale
a table is a correct queue and it is transactionally consistent with the rows it
processes, which a broker would not be.

Three type decorators let the same models and migrations run on SQLite, so the
local demo and the test suite exercise production code rather than stubs.

The frontend is Next.js 15 with a typed API client. Live case updates arrive over
SSE. 3D is used where spatial layout genuinely answers a question — clustering,
shared entities across cases — and every 3D view has a list equivalent.

---

## 5 · Demo walkthrough

Fifteen minutes, in this order. The script `python -m app.scripts.demo` runs the
same sequence in the terminal with real measured output at each step.

| # | Do this | Say this |
| --- | --- | --- |
| 1 | Sign in as **priya** (analyst) | "Four roles. Watch the navigation change." |
| 2 | Command Center | "Every number is computed from real cases, not a fixture." |
| 3 | Open **CLM-2026-80001** | "Eight documents, processed through the real pipeline at seed time." |
| 4 | Documents tab → the police report | "Image-only PDF. Text-layer coverage under 5%, so OCR ran — 0.99 confidence." |
| 5 | The towing receipt | "Failed at the OCR confidence floor. Named code, human message, resumable retry. It did not silently produce garbage." |
| 6 | Findings tab | "35 findings, each with a citation and a confidence capped by the quality of the page it came from." |
| 7 | Contradictions tab | "Two. Odometer 41,200 on the claim form against 63,880 at inspection; incident location differs across three documents. A naive version of this gave nine — the story of getting to two is the best engineering story in the project." |
| 8 | Semantic search → *notification window* | "Hybrid: dense plus lexical, fused for order, thresholded on an absolute score." |
| 9 | Copilot → *What is the notification window for a loss?* | "Answer with citations. Open **Why this answer?**" |
| 10 | Why this answer? | "Normalised query, candidate pool, per-chunk dense/lexical/fused scores, what crossed the threshold, what was dropped at citation binding." |
| 11 | Copilot → *What is the claimant's credit score?* | "Not in the evidence. It refuses. Refusal is a first-class answer type, and it is graded." |
| 12 | Sign in as **marcus** (reviewer) → case → **Decision** | "AI recommendation on the left, human decision on the right." |
| 13 | Point at the drivers | "Never a bare score. Signed drivers, each naming the signal and linking to evidence." |
| 14 | Tick two citations, override the action, record | "Agreement is computed on the server. I said reject; it records OVERTURNED. I could not file that as an agreement." |
| 15 | **Audit** → filter to this case | "Ledger and security log merged, append-only, with before/after on changes." |
| 16 | **Evaluation Lab** → run two experiments → compare | "Recall@K, MRR, citation correctness against a labelled set. Note what is marked unavailable and why — cost has no price with a local model, so it is not reported as zero." |
| 17 | **Observability** | "Per-route latency from middleware that writes on its own session, so a handler that rolled back cannot erase the record of its own failure." |

**Then sign in as `viewer` and try to upload.** Watching the refusal is more
convincing than describing the permission model.

---

## 6 · Concepts to be able to defend

If you cannot explain one of these in your own words, read the code before the
interview. Grouped by how likely they are to come up.

### Retrieval and RAG

- **Chunking strategy** — structure-aware versus fixed, and why chunk size trades
  precision against context.
- **Embeddings** — what a vector represents; why cosine similarity; why changing
  the embedder invalidates a calibrated threshold and requires a reindex.
- **Hybrid retrieval** — why dense alone misses exact identifiers and lexical
  alone misses paraphrase.
- **Reciprocal rank fusion** — how it works, and why it can order but cannot
  threshold (its scores depend only on rank).
- **Reranking** — what it costs and what it buys; the measured A/B here.
- **Recall@K, Precision@K, MRR, hit rate** — the definitions, and why recall
  matters more than precision when a human reads the results.
- **Faithfulness, answer relevance, citation correctness** — how each is computed
  in this codebase, not in the abstract.
- **Why gold labels reference documents, not chunks.**

### The AI/engineering boundary

- Why the AI layer has no write access.
- Why a refusal is a first-class answer type rather than an error.
- Confidence composition, and why extraction confidence is capped by OCR
  confidence.
- Prompt injection: neutralise in documents, refuse in questions, and why the
  asymmetry.
- What "structural grounding" means and how it differs from prompting for
  citations.

### Backend

- Why one database and no message broker, and where that stops being right.
- Conditional-`UPDATE` job claiming, and why it is safe under concurrency.
- Append-only ledger design; denormalised actor labels and why a join would be
  wrong here (the label must survive the user being renamed or deleted).
- Alembic autogenerate, the drift check in CI, and why downgrades are tested.
- `TypeDecorator`-based dialect portability.
- RBAC at three layers, and why cross-tenant reads return 404 rather than 403.
- Refresh-token rotation with reuse detection.
- Why the metrics middleware uses its own session.

### Frontend

- Server Components versus Client Components, and where the boundary falls here.
- Why there is no data-fetching library, and where that decision would flip.
- Optimistic updates and how they are rolled back.
- Streaming case updates over SSE, and why not WebSockets.
- Why 3D is never the only path to information.
- Accessibility: focus management, reduced-motion, and why placeholder-as-label
  is banned.

### Measurement and operations

- `available` versus zero, and the cost example.
- Why an unknown experiment configuration key raises instead of defaulting.
- Why comparison refuses to align metrics missing from any run.
- What the override rate measures, and why it must be derived server-side.
- Rate limiting: fixed window, its accuracy limits, and what a shared store
  would change.

### Be ready to say plainly

- The default embedder is feature hashing, not a neural model.
- The default generator is extractive, not generative.
- Entity extraction is rule-based.
- The evaluation set is small.
- The PostgreSQL and Docker paths are written but unverified in the environment
  this was built in, and CI has not been run on GitHub Actions.

Saying these first is stronger than being caught by them. Every one has a reason
and a stated cost in [`docs/19`](19-engineering-decisions.md).

---

## 7 · Questions worth asking back

- "How do you currently evaluate retrieval quality in production?"
- "Where does human review sit in your AI features — before or after the user
  sees the output?"
- "What happens when a model call fails in a user-facing path?"

These are the questions this project made me care about, which is the honest
reason to ask them.
