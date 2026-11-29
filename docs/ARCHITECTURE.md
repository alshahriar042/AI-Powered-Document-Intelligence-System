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
  K -->|file -> text / rows| X[Python extractor<br/>PyMuPDF, Tesseract+OpenCV,<br/>pandas/openpyxl/xlrd]
  K -->|structured JSON, embeddings| G[Gemini API]
  A -->|query embedding| G
  F[(uploads volume)] --- A
  F --- X
```

| Service | Owns | Scales by |
|---|---|---|
| `web` | UI; turns the httpOnly session cookie into a bearer token for the API | replicas |
| `api` | auth, request validation, uploads, review / corrections, search, stats | replicas (stateless) |
| `worker` (same codebase as `api`) | the processing pipeline | replicas + concurrency |
| `extractor` | file → text / OCR / sheet rows / page preview; no DB, not exposed outside Docker | replicas (CPU-heavy) |
| PostgreSQL + pgvector | all data, full-text index, vector index | — |
| Redis | BullMQ queue | — |

**Two languages:** OCR and spreadsheet parsing are strongest in Python; everything with state (API, DB, queue, LLM,
validation) is in NestJS. The extractor has one narrow job, so it can be scaled or replaced alone.

**pgvector, not a separate vector DB:** filters (supplier, date, amount, status) and similarity run in one SQL query,
with one backup. A dedicated store (e.g. Qdrant) is the next step at tens of millions of chunks.

## Pipeline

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
  X-->>W: text per page (PDF text layer, else 300 DPI render + OCR) / sheet rows
  W->>DB: pages (+ OCR confidence)
  W->>W: split pages into sections
  W->>G: classify + extract (JSON schema), max 4 in parallel, RPM-throttled
  W->>W: zod check + grounding check
  W->>DB: invoices / receipts, line items, issues
  W->>DB: validate: rules, duplicates, cross-verification
  W->>G: embeddings (records and pages, batches of 100)
  W->>DB: chunks; final status completed / needs_review
```

- **Stage log:** every stage writes `processing_events` (started / succeeded / failed, duration, attempt), shown as
  the processing history in the UI.
- **Classification:** each section is `invoice`, `receipt` or `other`. An `other` section creates no record unless an
  invoice number or total is found in it (then it is kept and sent to review). Receipts do not require a number.
- **No invented values:** the model must give an exact quote (`evidence`) for each value; the grounding check requires
  the quote to be in the source text and the value in the quote (numbers compared numerically, dates in any written
  form). Otherwise the value is set to `null` and flagged.
- **Failures:** a corrupted / encrypted / empty file fails at once with an error code (no retries). Transient errors
  (LLM 429/5xx/timeouts, extractor down) are retried with backoff and a fallback model; a failed job is retried by
  BullMQ and **resumes**: saved records and skipped sections are not sent to the LLM again.
- **Spreadsheets** are mapped by column headers, without an LLM.
- **OCR:** grayscale + median blur, Tesseract psm 4; white-on-dark bands inverted; ruled tables read cell by cell
  (one line per row, `cell | cell`); orientation detection only when the first read is poor. Settings chosen by
  measurement (see [EVALUATION.md](EVALUATION.md)).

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
    text detected_type "invoice|receipt|mixed|other"
    jsonb skipped_segments "sections classified other"
    text error_code
  }
  document_pages {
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
    text document_type "invoice|receipt"
    int page_from
    int page_to
    text sheet_name
    text invoice_number
    text number_key "folded O/0 I/1, indexed"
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
    uuid invoice_id "null for page chunks"
    int page_no
    text sheet_name
    text text
    vector embedding "768-d, HNSW cosine"
  }
  users {
    text email UK
    text password_hash "scrypt"
    text role
  }
```

Money is `DECIMAL`, compared in integer cents, never as floats.

## Validation rules

| Rule | Severity |
|---|---|
| required field missing (number for invoices, date, supplier, total) | error |
| not a number / negative amount | error |
| subtotal + tax ≠ total (tolerance 2 cents + 0.05%) | error |
| line items do not add up to subtotal | error |
| duplicate: same folded number (and supplier), or same supplier + date + total when the number is missing | error |
| PDF ↔ PDF / PDF ↔ Excel field mismatch | review |
| value not found in the text, low field confidence, low OCR confidence | review |
| qty × price ≠ amount, tax rate > 30%, future / pre-2000 date, missing currency, no match in the other source | warning |

`error` and `review` send a record to the review queue; warnings do not. Issue ids stay stable across re-validation,
so a reviewer's "accept" survives it.

## Search

- **Invoices & receipts:** keyword (number, supplier, any word; Postgres full-text + escaped `ILIKE`) or semantic
  (embedding of the record's fields, items and source text, first 2000 characters), with supplier / date / amount /
  status filters.
- **All documents:** the same, per page or sheet, including documents with no invoice. Table rows come back organised
  with their column names, emails, phones, amounts and dates.

## Security

- JWT (8 h) on every route except health and login; scrypt password hashes; admin created from env on first start;
  the API refuses to start with a weak `JWT_SECRET`.
- The browser never sees the token: Next.js keeps it in an `httpOnly`, `SameSite=Strict` cookie and proxies requests.
- Uploads: type from magic bytes, size limit, random names, private volume; the extractor stays inside the upload
  directory and is not published outside Docker.
- Rate limits (login 10/min, upload 20/min, overall 300/min), DTO whitelisting, no stack traces to clients.
- Document text is passed to the LLM as untrusted data; document content is not logged.
- Corrections are audited (field, old, new, who, when).
