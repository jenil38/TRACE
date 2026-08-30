# 09 — Document Processing Architecture

## 1. Pipeline

```
 upload
   |
 [1] INTAKE          sha256, mime sniff (magic bytes, not extension), size guard,
   |                 per-case dedupe, object-store PUT
   |
 [2] SCANNING        ClamAV; hit -> QUARANTINED (terminal, never rendered)
   |
 [3] EXTRACT         adapter by mime:
   |                   pdf    -> PyMuPDF text + blocks + fonts
   |                   image  -> straight to OCR
   |                   email  -> RFC822 parse: headers, body, attachments recursed
   |                   office -> LibreOffice headless -> PDF -> pdf adapter
   |                 measures text_layer_coverage
   |
 [4] OCR             only if text_layer_coverage < 0.05
   |                   deskew -> denoise -> adaptive threshold -> Tesseract/PaddleOCR
   |                   per-word confidence retained; page mean stored
   |
 [5] LAYOUT          reading order, headers/footers stripped, tables to structured
   |                 rows, section_path built from heading hierarchy
   |
 [6] CHUNK           semantic chunking, 512 tokens target / 64 overlap,
   |                 never split a table row or a numbered clause;
   |                 every chunk keeps page + bbox
   |
 [7] CLASSIFY        document class + confidence
   |
 [8] EXTRACT_FIELDS  class-specific schema -> Findings (PROPOSED)
   |
 [9] EMBED           batch -> vector(1024) -> pgvector
   |
 [10] INDEX          lexical tsvector + entity linking + coverage re-check
   |
  READY  -> emits DOCUMENT.READY, triggers case-level re-scoring
```

Each step is a separately retryable job keyed `(document_id, stage)` and writes a
`DOCUMENT.STAGE_COMPLETED` event, which is what the UI pipeline visual renders.

## 2. Why OCR is conditional, not universal

Running OCR on a born-digital PDF destroys quality: it discards exact text and reintroduces
character errors. The gate is `text_layer_coverage` — the fraction of page area covered by
extractable text blocks. Below 5%, the page is a scan. Between 5% and 60% the page is *mixed*
(a digital form with a scanned signature block), and only the empty regions are OCR'd, then
merged back by bbox. This hybrid path is where most real-world claim documents live.

## 3. Chunking rules

Naive fixed-window chunking is the single biggest cause of bad citations. Rules applied in order:

1. Never cross a document boundary.
2. Never split inside a table row; a table becomes one chunk per row group with a repeated header.
3. Never split a numbered policy clause — clause boundaries are hard boundaries.
4. Prefer heading boundaries; carry `section_path` down so a citation can say "§4.2 Exclusions".
5. Target 512 tokens, hard max 900, overlap 64 tokens between adjacent chunks.
6. Preserve the page and bbox union of the source blocks, so a citation can reopen the exact page and highlight the cited chunk. (The viewer highlights at page and chunk level; it does not composite a bbox overlay on the rendered PDF.)

## 4. Class-specific extraction schemas

| Document class | Extracted fields |
| --- | --- |
| `CLAIM_FORM` | claimant, policy number, incident date/time, location, description, claimed amount |
| `POLICE_REPORT` | report number, incident date/time, location, parties, officer, narrative, citations issued |
| `REPAIR_INVOICE` | vendor, invoice number, date, line items, labour hours, parts, total, VAT |
| `WITNESS_STATEMENT` | witness identity, contact, date of statement, narrative, relationship to claimant |
| `POLICY_SCHEDULE` | policy number, period, insured, coverages, limits, deductibles, exclusions |
| `RECEIPT` | merchant, date, total, payment method, items |
| `EMAIL_THREAD` | participants, thread timeline, assertions per message |
| `REGISTRATION` | VIN, plate, registered keeper, registration date |
| `ASSESSOR_REPORT` | assessor, inspection date, odometer, damage assessment, salvage value |

Each field carries its own confidence and its own citation. A form field extracted from a
low-confidence OCR region inherits a confidence penalty — extraction confidence is
`min(model_conf, ocr_conf_of_source_region)`, which prevents a confident model from laundering a
bad scan into a trusted fact.

## 5. Derivatives produced

| Derivative | Purpose |
| --- | --- |
| page PNG @ 150 dpi | viewer rendering |
| page thumbnail @ 320 px | evidence rail, document stack 3D textures |
| normalised text per page | lexical search, diffing |
| chunk JSON with bboxes | citation overlay |
| redacted variant (on demand) | export to third parties |

## 6. Failure taxonomy

| Code | Stage | User-facing message | Recovery |
| --- | --- | --- | --- |
| `ENCRYPTED_PDF` | extract | "This PDF is password protected." | prompt for password, re-run |
| `CORRUPT_FILE` | extract | "The file could not be read." | re-upload |
| `UNSUPPORTED_TYPE` | intake | "This file type isn't supported yet." | convert |
| `OCR_LOW_QUALITY` | ocr | "Scan quality is too low to read reliably." | request a better scan (templated) |
| `PAGE_LIMIT` | extract | "Document exceeds 500 pages." | split |
| `AV_POSITIVE` | scanning | "This file was quarantined by security." | none, security ticket |
| `EMBED_TIMEOUT` | embed | "Indexing is taking longer than expected." | auto-retry ×3 |

Failures are **surfaced in the evidence rail with the specific reason**, never as a generic error.
A named failure with a retry button is a product feature; a red toast is not.

## 7. Idempotency and reprocessing

Re-running a stage deletes and rewrites only that stage's artefacts, keyed by checksum. A model
upgrade triggers `maintenance` re-embedding without touching chunk text or bboxes, so existing
citations remain valid across model versions — a hard requirement for a system whose old
decisions must stay explainable.
