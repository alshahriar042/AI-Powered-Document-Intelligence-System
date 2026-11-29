# Architecture

## Components

```mermaid
flowchart LR
  U[Browser] -->|HTTPS, httpOnly cookie| W[Next.js web<br/>pages + same-origin proxy]
  W -->|Bearer JWT| A[NestJS API<br/>auth, upload, review, search]
  A --> P[(PostgreSQL 16<br/>+ pgvector)]
  A -->|enqueue| R[(Redis<br/>BullMQ)]
  A -->|page preview| X
  R --> K[NestJS worker<br/>pipeline]
  K --> P
  K -->|file -> text / rows| X[Python extractor<br/>FastAPI: PyMuPDF, Tesseract+OpenCV,<br/>pandas/openpyxl/xlrd]
  K -->|structured JSON, embeddings| G[Gemini API]
  A -->|query embedding| G
  F[(uploads volume)] --- A
  F --- X
```

| Service | Owns | Scales by |
|---|---|---|
| `web` (Next.js) | UI; turns the httpOnly session cookie into a bearer token for the API | replicas |
| `api` (NestJS) | auth, validation of requests, uploads, review/corrections, search, stats | replicas (stateless) |
| `worker` (NestJS, same codebase) | the processing pipeline | replicas + `concurrency` |
| `extractor` (Python) | file → text / OCR / sheet rows / page preview. Stateless, no DB, not exposed outside Docker | replicas (CPU-heavy) |
| PostgreSQL + pgvector | all data, full-text index, vector index | — |
| Redis | BullMQ job queue | — |

### Why two languages
OCR and spreadsheet parsing are strongest in Python (Tesseract, OpenCV, PyMuPDF, pandas). Everything with state —
API, database, queue, LLM calls, validation — lives in NestJS. The extractor has one narrow job and no database
access, so it can be scaled or replaced on its own.

### Why pgvector instead of a separate vector database
One database holds the invoices and their embeddings, so filters (supplier, date, amount, status) and similarity run
in one SQL query, with one backup and one consistency model. At much larger scale (tens of millions of chunks) a
dedicated store such as Qdrant would be the next step.

## Processing pipeline

```mermaid
sequenceDiagram
  participant API
  participant Q as BullMQ
  participant W as Worker
  participant X as Extractor
  participant G as Gemini
  participant DB as Postgres
  API->>API: magic-byte type check, SHA-256 (exact duplicate), random storage name
  API->>DB: document (queued) + event "upload"
  API->>Q: job (id = document id, 3 attempts, exponential backoff)
  Q->>W: process
  W->>X: /inspect, then /extract in 25-page batches
  X-->>W: text per page (PDF text layer, else render 300 DPI + OCR) / sheet rows
  W->>DB: pages (+ OCR confidence)
  W->>W: segment pages into invoices
  W->>G: structured extraction (JSON schema), max 4 in parallel, RPM-throttled
  W->>W: zod check + grounding check (values must appear in source text)
  W->>DB: invoices, line items, extraction issues
  W->>DB: validate: rules, duplicates, cross-verification
  W->>G: embeddings (batch of 100)
  W->>DB: chunks (vector) ; final status completed / needs_review
```

Every stage writes `processing_events` (started / succeeded / failed, duration, attempt), which is the processing
history shown in the UI.

**Failure handling.** A bad file (corrupted, encrypted, empty) raises an unrecoverable error: no retries, status
`failed` with an error code. Transient failures (LLM 429/5xx/timeouts, extractor down) are retried per call with
backoff and a fallback model; if a job still fails, BullMQ retries it, and **extraction resumes** — invoices already
saved are skipped, so a 1000-page document is not re-processed (or re-paid) from page 1. `POST /jobs/retry-failed`
re-queues only processing errors.

**No invented values.** The prompt asks for an exact quote (`evidence`) for every value; the grounding check then
requires the quote to be in the source text and the value to be in the quote (numbers compared numerically, dates in
any written form). Anything that fails is set to `null` and flagged for review.

## Database schema

```mermaid
erDiagram
  documents ||--o{ document_pages : has
  documents ||--o{ processing_events : logs
  documents ||--o{ invoices : contains
  documents ||--o{ chunks : indexed_as
  invoices ||--o{ invoice_line_items : has
  invoices ||--o{ validation_issues : has
  invoices ||--o{ corrections : audited_by
  invoices ||--o{ cross_verifications : "invoice_a / invoice_b"

  documents {
    uuid id PK
    text original_name
    text kind "pdf|image|xlsx|xls|csv"
    text sha256 UK
    text storage_name "random, private"
    int page_count
    enum status "queued|processing|completed|needs_review|failed"
    text error_code
  }
  document_pages {
    uuid id PK
    int page_no
    text sheet_name
    text text "GIN full-text index"
    jsonb rows "spreadsheet rows"
    text method "text|ocr|sheet"
    float ocr_confidence
    bool low_confidence
  }
  processing_events {
    text stage
    text status
    int duration_ms
    int attempt
  }
  invoices {
    uuid id PK
    int page_from
    int page_to
    text sheet_name
    text invoice_number
    text number_key "folded, indexed"
    date invoice_date
    text supplier
    text customer
    decimal subtotal
    decimal tax
    decimal total
    char currency
    jsonb fields "value, confidence, source_page, evidence"
    enum status
  }
  invoice_line_items {
    int position
    text description
    decimal quantity
    decimal unit_price
    decimal amount
  }
  validation_issues {
    text rule
    text field
    enum severity "error|warning|review"
    text message
    timestamp resolved_at
  }
  corrections {
    text field
    text old_value
    text new_value
    text corrected_by
  }
  cross_verifications {
    uuid invoice_a_id
    uuid invoice_b_id
    text status "matched|mismatched|missing_in_other_source"
    jsonb mismatches
  }
  chunks {
    uuid invoice_id
    text text
    vector embedding "768-d, HNSW cosine"
  }
  users {
    text email UK
    text password_hash "scrypt"
    text role
  }
```

Money is stored as `DECIMAL` and compared in integer cents; never floats.

## Validation rules

| Rule | Severity |
|---|---|
| required field missing (number, date, supplier, total) | error |
| not a number / negative amount | error |
| subtotal + tax ≠ total (tolerance 2 cents + 0.05%) | error |
| line items do not add up to subtotal | error |
| duplicate: same folded invoice number (and supplier), or same supplier + date + total when a number is missing | error |
| PDF ↔ PDF / PDF ↔ Excel field mismatch | review |
| value not found in document text, low field confidence, low OCR confidence | review |
| qty × price ≠ amount, tax rate > 30 %, future / pre-2000 date, missing currency, no matching record in the other source | warning |

`error` and `review` put an invoice in the review queue; warnings are shown but do not block. Issue rows keep a
stable id across re-validation, and a reviewer's "accept" survives re-validation.

## Security

- JWT (8 h) on every API route except health and login; passwords hashed with scrypt; admin created from env on
  first start (no default password in code).
- Browser never sees the token: Next.js stores it in an `httpOnly`, `SameSite=Strict` cookie and proxies requests.
- Uploads: type from magic bytes, size limit, random file names, private volume; extractor resolves names inside
  the upload dir only (no path traversal) and is not published outside the Docker network.
- Rate limits (login 10/min, upload 20/min, overall 300/min), DTO whitelisting, no stack traces to clients.
- Document text is passed to the LLM as untrusted data; personal data is not logged.
- Corrections are audited (field, old, new, who, when).
