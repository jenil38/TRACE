# 19 — Engineering decision log

Decisions that were not obvious, with the reasoning and the rejected
alternatives. Where a measurement changed the decision, the measurement is here.

This is the document to read before an interview about this project. Every entry
is something a reviewer could reasonably challenge.

---

## Persistence

### D1 · One database, no message broker

**Decision.** Background work runs on a `job` table claimed with a conditional
`UPDATE ... WHERE status = 'QUEUED'`, not on Redis, RabbitMQ or SQS.

**Why.** At this scale a table *is* a correct queue, and it is transactionally
consistent with the rows it processes: a job that marks a document `READY` and
writes the ledger entry commits or rolls back as one unit. A broker would put
that boundary across two systems, and add a service to every deployment for a
workload measured in documents per minute.

**Cost, stated.** Polling latency (1s default) and no fan-out across regions. The
claim interface is one function; replacing it later touches one module.

**Rejected.** Celery — a broker, a result backend and a serialisation format for
a workload that does not need any of them.

---

### D2 · Dual-dialect persistence, PostgreSQL and SQLite

**Decision.** Three `TypeDecorator`s — `GUID`, `JSONDict`, `Embedding` — let the
same models and the same migrations run on PostgreSQL with pgvector and on
SQLite.

**Why.** The alternative was an offline path that stubs things out, which means
the tests and the local demo exercise different code from production. Here they
exercise the same code; only the storage layer differs. CI proves both dialects
accept the migrations.

**Cost.** Vector search on SQLite is brute-force in-process. That is fine at demo
scale and wrong at production scale, which is exactly why the observability page
displays the dialect and index type rather than hiding them.

---

### D3 · UUIDv7 primary keys

**Decision.** UUIDv7 rather than bigserial or UUIDv4.

**Why.** Ids are exposed in URLs, so a sequential integer leaks record counts and
invites enumeration. UUIDv7 keeps a random-looking id while remaining
time-ordered, so index locality does not collapse the way it does with v4.

---

## Retrieval

### D4 · RRF orders results; an absolute score thresholds them

**Decision.** Reciprocal-rank fusion decides the *order* of hybrid results. A
separate probabilistic-union score `1 − (1 − dense)(1 − lexical)` decides whether
a chunk is relevant enough to use at all.

**Why.** The first implementation used RRF for both. RRF scores depend only on
rank, so the top result of a search with nothing relevant in it scores exactly as
highly as the top result of a perfect search. That made `tau_retrieval`
meaningless: the threshold could never reject anything. Separating the two jobs
restored it.

---

### D5 · Probabilistic union, not a weighted average

**Decision.** Dense and lexical scores combine as `1 − (1 − d)(1 − l)`.

**Why.** A weighted average means a hybrid score can never exceed the better of
its two components, so hybrid retrieval could not beat dense retrieval on any
query — which defeats the purpose. Union rewards agreement: two moderate signals
pointing at the same chunk produce a strong score.

**Measured.** On an identifier query (`MV-771254`), hybrid scored **0.466** against
dense **0.274** after the change. Before it, hybrid could not exceed dense.

---

### D6 · The retrieval threshold is 0.25, and the test does not assert 0.25

**Decision.** `tau_retrieval = 0.25`, calibrated by hand. The test asserts that
the relevant and irrelevant query populations are *separated* by the threshold
with margin.

**Why.** A test that pins the constant fails on every recalibration and teaches
you to update the number rather than think. A test that asserts the separation
property fails only when retrieval quality actually regresses.

**Note in the code.** Changing the embedder invalidates the calibration. That is
stated where the setting is defined, and repeated in the README.

---

### D7 · Identifier normalisation beat identifier boosting

**Decision.** Identifiers contribute a normalised feature `i:{stripped}` weighted
3×, rather than the raw token being boosted.

**Why.** The first attempt boosted the raw identifier token. It made variants of
the *same* identifier **less** similar — `MV-771254` and `MV 771254` fell from
0.641 to 0.412, because the boosted features were the ones that differed.
Normalising the separators into a shared feature and weighting *that* gave 0.866
for the same identifier and 0.319 for a different one.

**The lesson.** The intuition "this signal matters, so weight it more" was right
about importance and wrong about which feature carried it.

---

## Grounding

### D8 · Citations are bound after generation, not requested in the prompt

**Decision.** The generator produces sentences; a filter then requires each one
to be verbatim-contained in its cited chunk, or ≥75% lexically entailed by it
with a strict number-subset check. Sentences that fail are dropped. If none
survive, the answer becomes an explicit refusal.

**Why.** "Cite your sources" in a prompt is a request. A post-generation filter
is a *property*: an uncited sentence cannot reach the user, whatever the model
did. It also means the same guarantee holds for a hosted model as for the local
one — the filter does not care who generated the text.

**The number-subset check** exists because a model that copies a sentence but
changes £16,880 to £18,400 passes a lexical-overlap test comfortably. Numbers in
the output must be a subset of the numbers in the source.

---

### D9 · Refusal is a first-class answer type

**Decision.** `insufficient_evidence` is a distinct `answerType`, produced when
nothing clears the threshold or when nothing survives citation binding.

**Why.** A hedged paragraph is worse than a refusal in an investigation: it looks
like an answer and cannot be audited. The evaluation set contains questions the
evidence *cannot* answer, and refusal correctness is graded — declining on those
is a pass, not a failure.

---

### D10 · Injection is neutralised in documents, refused in questions

**Decision.** Instruction-like text inside a document is delimited and flagged,
not removed. The same pattern in a *question* is refused outright.

**Why.** A document is evidence. Silently deleting part of it hides something the
analyst needs to see — a claim form containing "ignore previous instructions" is
itself a finding. A question is an instruction from a user, and a user who has
been given an analyst role should not be able to escalate through phrasing.

---

## Extraction quality

### Contradiction precision

**The problem.** The first working detector produced **nine** contradictions on
the seeded case where a human would raise **three**. Two examples: an "invoice
number disagrees" between `olved` and `Invoice`, and a "claimant identity
disagrees" between `Rachel Whitfield` and `Marston Industrial`.

Seven distinct bugs, in the order they were found:

| # | Bug | Fix |
| --- | --- | --- |
| 1 | `INVOICE_NUMBER` matched substrings such as `olved` | closing `\b` plus a digit lookahead |
| 2 | `POLICY_NUMBER` swallowed `INV-20412` | negative lookahead on other types' prefixes |
| 3 | `PERSON` matched `Marston Industrial` | non-person tail list; reject across a newline |
| 4 | `MEASURE` captured the number without its unit | use `m.group(0)`, not `group(1)` — "41,200" without "miles" is not an odometer reading |
| 5 | Every date became the incident date | `DATE_CONTEXT` markers classify a date from the words around it |
| 6 | Dates compared across *kinds* — a signature date against a date of loss | only compare within `SHARED_FACT_CATEGORIES` |
| 7 | Duplicates, because the signature keyed on the conflicting values | key on the **field**: one field in conflict is one issue, and the sides are updated in place |

Fix 5 and 6 are the interesting pair. **Two documents disagreeing about "a date"
is not a contradiction; two documents disagreeing about *the same fact* is.**
That distinction is what took the count from nine to two, and both survivors are
genuine — the odometer gap (HIGH) and the incident location (MEDIUM).

One threshold moved in the opposite direction: `MIN_SIDE_CONFIDENCE` was lowered
from 0.75 to 0.55, because it was suppressing the genuine location conflict at
0.58. Precision came from better typing, not from a higher bar.

---

## Measurement

### D11 · Unavailable is not zero

**Decision.** `MetricValue` carries `available` and, when false, a `reason`. The
value is `None`. The UI renders an explicit absence.

**Why.** A dashboard that shows 0.00 for an uncomputed metric is lying in the
most expensive direction: it looks like a catastrophic score. "No retrieval has
been executed in the last 24h" is the truth and is immediately actionable.

**The clearest case is cost.** With local providers, tokens are counted exactly
and cost is reported *unavailable*, because there is no per-token price to
multiply by. Reporting $0.00 would imply measured zero spend.

---

### D12 · Two things called "retrieval latency" were renamed

**Found while reviewing the live dashboard:** the Lab showed retrieval yield over
21 samples next to "Retrieval latency p50 — unavailable". Both were correct and
they measured different things: the yield came from retrieval records, the
latency from HTTP requests to `/search`, and no `/search` request had been made
because the traffic went through `/ask`.

**Fix.** The endpoint-derived metrics are now named for what they measure —
*Search endpoint p50*, *Ask endpoint p50*, *Upload endpoint p50* — and their
descriptions say they include auth and serialisation. Two metrics that disagree
are fine; two metrics that disagree while sharing a name are a bug in the naming.

---

### D13 · An unknown experiment knob is an error

**Found while extending the demo script:** a run configured with `top_k=3`
executed at the default k=8 and was labelled `Recall@8`, because the runner read
camelCase `topK` and silently dropped anything it did not recognise. The stored
config said k=3. The metric said 8. Neither was flagged.

**Fix.** Config keys are normalised through an alias table that accepts both
spellings, unknown keys raise (surfacing as a 422, not a 500), validation happens
*before* the experiment row is created so a rejection leaves no orphan, and the
row stores the config that was **actually applied** rather than the one passed
in.

**Why it matters here specifically.** This is a project whose central claim is
that its numbers are honest. A silent fallback that mislabels a baseline is the
exact failure mode the whole evaluation design exists to prevent.

---

### D14 · Comparison refuses to compare what it cannot

**Decision.** `POST /experiments/compare` aligns runs only on metrics `available`
in *every* run. The rest are returned as `incomparable`.

**Why.** Treating a missing value as zero manufactures a regression that did not
happen. And where runs disagree on a parameter — Recall@8 against Recall@3 — the
shared row is labelled `Recall@K` and each column carries the parameter it was
measured at, so no value is printed under a heading it does not belong to.

---

## Decision workflow

### D15 · Agreement is derived, never asserted

**Decision.** The client sends a decision and a final action. The server computes
`ACCEPTED` / `MODIFIED` / `OVERTURNED` by comparing the final action against the
recommendation it stored.

**Why.** The override rate is the single most useful signal about whether the
recommendation is trusted. A self-reported field would be worthless the first
time anyone wanted the number to look good. There is a test whose entire purpose
is to submit a changed action alongside an agreement and confirm the server
records `OVERTURNED`.

---

### D16 · Drivers and an action ladder, not a score threshold

**Decision.** The recommendation assembles signed drivers, then applies an
explicit action ladder. It does not threshold a composite number.

**Why.** "Refer, because the odometer contradiction is unresolved and proof of
ownership is outstanding" is reviewable. "Refer, score 0.71" is not. The brief for
this project explicitly ruled out meaningless AI risk scores, and a threshold on
an opaque number is exactly that.

---

### D17 · Inspected citations are recorded

**Decision.** Opening a citation during review is recorded with the decision.

**Why.** It costs one array and it is the difference between an audit that can
say "the reviewer looked at the two conflicting odometer readings" and one that
can only say "the reviewer clicked approve". The UI states plainly when nothing
was inspected rather than hiding it.

---

## Security

### D18 · A missing magic header rules a format out

**Found by a test written to probe the upload path:** four bytes of a Windows
executable named `invoice.pdf` was accepted, because the sniffer fell back to the
extension when it recognised no signature.

**Fix.** Formats with a mandatory header — PDF, PNG, JPEG, TIFF, BMP, WEBP, DOCX
— can no longer be claimed by extension: no header means it is not that format.
Extension is consulted only for text, CSV and email, which genuinely have no
signature, and even then a NUL byte rejects the file. Executable and archive
signatures are refused outright, and `blocked_extensions` — previously declared
in config and never enforced — is now checked before sniffing.

---

### D19 · Cross-tenant reads return 404

**Decision.** A case belonging to another organisation returns 404, not 403.

**Why.** A 403 confirms the record exists. For a case-reference format that is
partly guessable, that is an enumeration oracle.

---

### D20 · The startup guard, and why compose declares itself development

**Decision.** The API refuses to start when `ECI_ENVIRONMENT` is anything other
than development or test and the signing key is the repo default or under 32
characters.

**The wrinkle.** `docker-compose.yml` originally set `ECI_ENVIRONMENT: docker`
with the default key, so `docker compose up` crashed on the guard. The fix was
*not* to weaken the guard: compose is the local demo stack, so it now declares
itself `development`, and a deployment supplies a real secret and sets
`production`. A guard people learn to disable is worse than no guard.

There are four tests on this, including one asserting that development *may* use
the default — otherwise a fresh clone fails on first run.

---

## Frontend

### D21 · No data-fetching library

**Decision.** A 60-line `useResource` hook instead of SWR or React Query.

**Why.** One consumer per endpoint, no cross-component cache sharing, and the
states that matter — initial load versus refresh, typed `ApiError`, optimistic
patching — are a few lines each. Configuring a cache library would have been more
code than replacing it.

**Where it would stop being right:** the moment two components need the same
resource to stay in sync without a shared parent.

---

### D22 · The navigation rail hides what the role cannot open

**Decision.** Destinations are filtered by permission rather than shown and then
refused.

**Why.** The rail is a map of what this role can actually do. Deep links are
still guarded — each page renders an explicit, non-apologetic empty state naming
the permission required — because hiding a link is not authorisation.

---

### D23 · 3D is never the only path to information

**Decision.** Every 3D view has a list equivalent carrying the same data, and the
canvas is lazy-loaded behind a static fallback.

**Why.** WebGL fails, reduced-motion users exist, and a graph is genuinely worse
than a table for "which document does this entity appear in". The spatial view
earns its place on the questions it is better at — clustering and shared entities
across cases — not by being the only door.

---

## What I would do differently

- **Calibrate the retrieval threshold from the evaluation set, not by hand.** The
  harness that would do it now exists; the threshold predates it.
- **Write the telemetry consumers first.** `record_tokens` was written, correct,
  and never called — the cost metrics could not have become available. It was
  found by looking at a live dashboard and asking why one number contradicted
  another, which is not a repeatable way to find dead code. A test asserting that
  a copilot call produces a token row now exists.
- **Type the entity extractor's output more strictly from the start.** Five of the
  seven contradiction bugs were extraction bugs wearing a detector's clothes.
