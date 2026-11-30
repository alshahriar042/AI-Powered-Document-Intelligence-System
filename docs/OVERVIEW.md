# DocIntel — AI-Powered Document Intelligence System

**Al Shahriar** · AI Engineer assessment, Care Guide BD

Live: https://ai.alshahriar.dev · Code: https://github.com/alshahriar042/AI-Powered-Document-Intelligence-System ·
Video: https://youtu.be/BVoy3kKq42U

DocIntel takes invoices, receipts, scans, photos and spreadsheets. It reads them (OCR when needed), extracts invoice
fields with an LLM **without inventing values**, validates them, cross-checks PDF ↔ PDF and PDF ↔ Excel, and makes
everything searchable by keyword and by meaning. Flagged records are fixed by a reviewer next to the source page.

| Result (measured, labeled synthetic set: 50 files, 88 records) | |
|---|---:|
| Field accuracy | **99.6%** (701/704) |
| Document type (invoice / receipt / other) | **48/48** |
| Document success rate / failure rate | **100% / 0%** |
| Planted errors detected (wrong total, missing number, duplicate, PDF↔Excel mismatch, missing in ledger) | **15/15** |
| Clean records wrongly sent to review | 1/73 |
| Processing time per document, mean / median | 20.8 s / 11.0 s |

## How each task is covered

| Task | Implementation |
|---|---|
| 1. Processing | PDF, JPG, PNG, TIFF, XLSX, XLS, CSV. Text layer via PyMuPDF; scans and images via Tesseract + OpenCV at 300 DPI (grayscale, denoise, inverted dark bands, ruled tables read cell by cell, rotation retry). Long PDFs in 25-page batches; all sheets read. Corrupted / encrypted / empty files fail at once with an error code. |
| 2. AI extraction | Gemini with a JSON schema: number, date, supplier, customer, subtotal, tax, total, currency, line items. Each value carries a confidence and an exact quote; a **grounding check** nulls and flags any value not found in the source text. |
| 3. Validation | Missing fields, bad numbers, subtotal + tax ≠ total, line items ≠ subtotal, duplicates (number folded O/0, I/1), cross-source mismatches, low OCR confidence. Errors go to a review queue. |
| 4. API | NestJS REST: upload, status + stage history, results, search, corrections (audited), reprocess, retry failed. OCR and LLM work runs in a BullMQ worker with retries and backoff. Swagger at `/api/docs`. |
| 5. Database & search | PostgreSQL 16 + pgvector: documents, pages, records, line items, issues, corrections, cross-checks, processing events, embeddings. Keyword (full-text + filters) and semantic (768-d embeddings, HNSW). |
| 6. Frontend | Next.js: multi-file upload with progress, live status, page previews, review queue, editable fields beside the source page, cross-checks, search. |
| 7. Testing | 48 Jest + 21 pytest tests (all pass), 5 end-to-end scripts on the real stack, evaluation script with ground truth. Saved outputs in `docs/test-results/`. |

## Design decisions

- **Python only where it is strongest** (OCR, spreadsheets); state, queue, LLM and validation live in NestJS. Each
  service scales on its own: more workers for throughput, more extractors for OCR.
- **pgvector instead of a separate vector DB:** filters and similarity in one SQL query, one backup.
- **Reliability:** every stage is logged; LLM / extractor errors are retried with backoff and a fallback model; a
  retried job resumes without repeating finished LLM calls.

## Architecture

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
  API->>Q: job (3 attempts, exponential backoff)
  Q->>W: process
  W->>X: extract in 25-page batches
  X-->>W: text per page (text layer or OCR) / sheet rows
  W->>DB: pages (+ OCR confidence)
  W->>W: split pages into sections
  W->>G: classify + extract (JSON schema), rate-limited
  W->>W: schema check + grounding check
  W->>DB: records, line items, issues
  W->>DB: validate: rules, duplicates, cross-verification
  W->>G: embeddings
  W->>DB: chunks, final status completed / needs_review
```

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
    enum status "queued|processing|completed|needs_review|failed"
    text detected_type "invoice|receipt|mixed|other"
    text error_code
  }
  document_pages {
    int page_no
    text sheet_name
    text text "GIN full-text index"
    jsonb rows "spreadsheet rows"
    text method "text|ocr|sheet"
    float ocr_confidence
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
    text invoice_number
    text number_key "folded O/0 I/1"
    date invoice_date
    text supplier
    text customer
    decimal subtotal
    decimal tax
    decimal total
    char currency
    jsonb fields "value, confidence, page, evidence"
    enum status
  }
  invoice_line_items {
    text description
    decimal quantity
    decimal unit_price
    decimal amount
  }
  validation_issues {
    text rule
    text field
    enum severity "error|warning|review"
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
    text status "matched|mismatched|missing"
    jsonb mismatches
  }
  chunks {
    uuid invoice_id "null for page chunks"
    int page_no
    vector embedding "768-d, HNSW"
  }
```

Money is `DECIMAL` and compared in integer cents.

## Evaluation

`eval/generate.py` builds 50 files with exact ground truth (digital, scanned and photographed invoices, TIFF, a
20-invoice PDF, broken invoices, re-sent duplicates, XLSX and CSV ledgers, receipts, non-invoice documents, corrupted
files). `eval/run.py` uploads them to the running system and scores the output. Raw results:
`eval/results/results.json`.

- All 8 fields are 100% correct except invoice number (96.6%): 3 OCR misreads on scans (`S!-20260014`, `ROOO65`).
- 0 records missed, 0 invented; line-item amounts 100%.
- Measuring OCR settings raised scan accuracy from 76.6% to 96.9% (deskew was breaking characters, so it was removed).
- Spreadsheets take about 4 s; LLM documents depend on Gemini latency (free tier, one worker, 577.7 s for the set).

## Security and production

JWT on every route; the token stays in an `httpOnly`, `SameSite=Strict` cookie; scrypt passwords; uploads checked by
magic bytes, size-limited and stored under random names; rate limits; document text treated as untrusted by the LLM;
all corrections audited. In production only the web app is exposed (behind nginx + TLS), containers are
memory-capped and restart automatically.

## Run it

```bash
cp .env.example .env     # GEMINI_API_KEY, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
docker compose up -d --build
```

Web http://localhost:3000 · Swagger http://localhost:3001/api/docs. Details: `README.md`.

## AI use and limits

- **In the app:** Gemini for classification + extraction and `gemini-embedding-001` for search. OCR, validation,
  duplicates and cross-checks are rule-based. Full prompt: `docs/AI_DISCLOSURE.md`.
- **In development:** built with Claude Code as a pair-programming assistant, directed and reviewed by me. The
  walkthrough narration uses an AI clone of my voice.
- **Limits:** the dataset is synthetic, so real invoices (complex layouts, stamps, Bangla) will score lower; one
  free-tier key limits throughput (~35 min for 1000 invoices); a vision-model re-read of poor OCR pages is not built.
