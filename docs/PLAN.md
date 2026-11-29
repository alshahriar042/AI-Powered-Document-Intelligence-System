# AI-Powered Document Intelligence System — Build Plan

Deadline: 5 days. Goal: a working, tested system with honest, measured metrics, built on the task's suggested stack. Every requirement in the task PDF maps to a section below.

---

## 1. Tech stack (and why)

| Layer | Choice | Why |
|---|---|---|
| Frontend | **Next.js (React) + Tailwind** | Suggested stack; fast to build tables, forms, uploads. |
| Backend API | **NestJS (Node.js, TypeScript)** | Suggested stack; modules, DTO validation, guards and BullMQ integration built in. |
| Queue / jobs | **Redis + BullMQ** (`@nestjs/bullmq`) | Background OCR/AI jobs with retries, backoff, concurrency, failed-job list. |
| Document extraction | **Python 3.12 + FastAPI** internal service | OCR and spreadsheet parsing are strongest in Python. |
| Digital PDF | **PyMuPDF** | Fast text extraction and page rendering; handles 1000-page files page by page. |
| OCR | **Tesseract (pytesseract) + OpenCV preprocessing** (grayscale, denoise, deskew, threshold, auto-rotate) | Free, reliable, gives per-word confidence. **LLM vision** fallback for pages with low OCR confidence. |
| Images | **Pillow** (JPG, PNG, multi-page TIFF) | |
| Spreadsheets | **pandas + openpyxl** (XLSX), **xlrd** (XLS), pandas CSV (delimiter/encoding sniffing) | Suggested stack; all sheets, computed values. |
| LLM | **Google Gemini API** (extraction with JSON schema; `gemini-embedding-001` for embeddings) | Structured output, low cost; already used in my eHRM project. Behind an interface, so OpenAI/Claude can be swapped in. |
| Database | **PostgreSQL 16** | Relational data (invoices, line items, issues) + JSONB + full-text search. |
| Vector database | **pgvector** (inside PostgreSQL) | Vector search next to the data it describes: one database, one backup, filters + similarity in one SQL query. Qdrant would be the choice at much larger scale. |
| ORM | **Prisma** (raw SQL for vector / full-text queries) | Typed schema + migrations. |
| Packaging | **Docker Compose**: `web`, `api`, `worker`, `extractor`, `postgres`, `redis` | One command to run everything. |

### Why two backend languages?
Ownership is split cleanly:
- **Python `extractor`** owns *file → text/rows*: it is stateless, has no database access, gets a file path (shared volume) and page range, and returns pages, text, OCR confidence and sheet rows.
- **NestJS** owns everything else: API, database, queue orchestration, LLM calls, validation, cross-verification, search.

So each language does what it is best at, and the extractor can be scaled on its own (OCR is the CPU-heavy part).

---

## 2. Architecture

```
 Next.js (web) ──► NestJS API ──► PostgreSQL + pgvector
                      │                 ▲
                      ▼                 │
                Redis / BullMQ ──► NestJS workers ──► Gemini API
                                        │
                                        ▼
                              Python extractor (FastAPI)
                              PyMuPDF · Tesseract/OpenCV · pandas/openpyxl
                                        │
                                 shared file storage (volume)
```

### Repository layout
```
/apps/web            Next.js frontend
/apps/api            NestJS API + BullMQ workers (same codebase, separate process)
/services/extractor  Python FastAPI: PDF / OCR / image / spreadsheet extraction
/eval                dataset generator + labeled ground truth + eval runner
/docs                architecture diagram, DB schema, evaluation report, AI disclosure
docker-compose.yml
```

### Processing pipeline (BullMQ flow; each stage logged to `processing_events`)
1. **Upload & intake** (API) — save file privately with a random name, SHA-256 hash (exact-duplicate check), detect real type from magic bytes, status `queued`.
2. **Split** (worker → extractor `/inspect`) — page count / sheet list. Large PDFs (~1000 pages) are split into page batches (e.g. 25 pages per job) so one bad page never fails the whole file and batches run in parallel.
3. **Extract** (extractor `/extract`)
   - Digital PDF page → PyMuPDF text.
   - Page with little/no text → render to image → OpenCV cleanup → Tesseract, with mean confidence.
   - JPG/PNG/TIFF (multi-page) → same OCR path.
   - XLSX/XLS/CSV → rows per sheet with detected header row.
   - Corrupted / encrypted / empty file → structured error (`code`, `message`), stage `failed`, retryable.
4. **Invoice segmentation** — one big PDF holds many invoices; group pages into invoices by boundary signals (new invoice number, "Invoice" header, "Page 1 of N").
5. **AI extraction** — Gemini with a strict JSON schema (section 3). Low-confidence OCR pages can be re-read with Gemini vision.
6. **Grounding check (no invented values)** — every extracted value must appear in the source text (after normalising numbers/dates). Not found → `null` + flag.
7. **Validation** — rules in section 4 → `validation_issues`.
8. **Cross-verification** — PDF↔PDF and PDF↔Excel (section 5).
9. **Indexing** — `tsvector` for keyword search + embeddings in pgvector for semantic search.
10. **Final status** — `completed`, `needs_review` or `failed`.

Jobs are idempotent (safe to retry), have per-stage timeouts, exponential backoff, and land in a failed list that the API can re-queue.

---

## 3. AI extraction (Task 2)

Output schema (every field nullable — missing means `null`, never a guess):

```json
{
  "invoice_number": {"value": "INV-1042", "confidence": 0.97, "source_page": 3, "evidence": "Invoice No: INV-1042"},
  "invoice_date":   {"value": "2026-10-14", "confidence": 0.95, "source_page": 3, "evidence": "Date: 14/10/2026"},
  "supplier_name":  {...}, "customer_name": {...},
  "subtotal": {...}, "tax": {...}, "total": {...},
  "currency": {"value": "BDT", ...},
  "line_items": [{"description": "...", "quantity": 2, "unit_price": 150.00, "amount": 300.00}]
}
```

Rules (in the prompt *and* enforced in code):
- "If a value is not clearly present, return null." The grounding check enforces it.
- Normalise: dates → ISO `YYYY-MM-DD`; amounts → decimals; currency → ISO code (`৳`/`Tk` → `BDT`; `$` → `USD` only if unambiguous, else `null`).
- Output validated with **zod**; invalid JSON → one retry, then `needs_review`.
- Document text is wrapped and treated as **data, not instructions** (prompt-injection guard).
- Spreadsheets with clear headers are mapped by rules first; the LLM is used only for messy sheets (faster, cheaper, more accurate).

---

## 4. Validation rules (Task 3)

| Rule | Check | Severity |
|---|---|---|
| Required fields | invoice_number, invoice_date, supplier_name, total present | error |
| Numeric format | amounts parse as numbers; not negative unless credit note | error |
| Line-item sum | Σ line amounts ≈ subtotal (± 0.01 or 0.5%) | error |
| Line math | quantity × unit_price ≈ amount | warning |
| Total math | subtotal + tax ≈ total | error |
| Tax sanity | tax rate between 0% and 30% | warning |
| Date sanity | valid, not in the future, not before 2000 | warning |
| Duplicate (exact) | same file hash | error |
| Duplicate (business) | same supplier + normalised invoice_number, or same supplier + date + total | error |
| Low confidence | any key field below confidence threshold | review |

Money is handled as decimals (never floats). Any error or review flag → **manual review queue**. Rules are pure functions → easy to unit test.

---

## 5. Cross-verification (scenario: PDF↔PDF, PDF↔Excel)

- **Match key**: normalised invoice_number + supplier; fallback: supplier + date + total.
- **PDF ↔ PDF**: e.g. invoice vs receipt/copy — compare total, tax, date, line items; list every mismatch.
- **PDF ↔ Excel**: ledger/export row vs extracted invoice — per-field comparison with column mapping.
- Stored in `cross_verifications` as `matched` / `mismatched` / `missing_in_other_source`, shown side by side in the UI.

---

## 6. Database schema (Task 5) — PostgreSQL

| Table | Key columns |
|---|---|
| `documents` | id, original_name, mime, size, sha256, storage_path, page_count, status, error_code, error_message, uploaded_by, timestamps |
| `document_pages` | document_id, page_no / sheet_name, text, method (`text`/`ocr`/`vision`/`sheet`), ocr_confidence |
| `processing_events` | document_id, stage, status, message, duration_ms, attempt, created_at *(processing history)* |
| `invoices` | document_id, page_from, page_to, invoice_number, invoice_date, supplier, customer, subtotal, tax, total, currency, fields (JSONB: confidence + evidence), status, search_tsv |
| `invoice_line_items` | invoice_id, description, quantity, unit_price, amount |
| `validation_issues` | invoice_id, rule, field, severity, message, resolved_at |
| `corrections` | invoice_id, field, old_value, new_value, corrected_by, created_at *(audit trail)* |
| `cross_verifications` | invoice_a_id, invoice_b_id or sheet row ref, status, mismatches (JSONB) |
| `chunks` | document_id, invoice_id, page_no, text, embedding `vector(768)` |
| `users` | id, email, password_hash, role |

Indexes: unique `sha256`; `(supplier, invoice_number)`; GIN on `search_tsv`; HNSW on `embedding`; `status` for the review queue.

---

## 7. REST API (Task 4) — NestJS

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/login` | JWT login |
| POST | `/api/documents` | Upload multiple files (multipart) |
| GET | `/api/documents` | List with filters (status, type, date, supplier) |
| GET | `/api/documents/:id` | Status + processing history |
| GET | `/api/documents/:id/invoices` | Extracted results |
| GET | `/api/invoices/:id` | One invoice with fields, evidence, issues |
| PATCH | `/api/invoices/:id` | Manual correction (audited, re-validated) |
| POST | `/api/documents/:id/reprocess` | Re-run a failed / flagged document |
| POST | `/api/jobs/retry-failed` | Re-queue all failed jobs |
| GET | `/api/search?q=&mode=keyword\|semantic&…` | Keyword + semantic search with filters |
| GET | `/api/review-queue` | Invoices needing manual review |
| GET | `/api/cross-verifications` | Cross-check results |
| GET | `/api/stats` | Counts, success/failure rate, avg processing time |

DTO validation with `class-validator`; JWT guard on every route; `@nestjs/throttler` on upload and search; OpenAPI docs via `@nestjs/swagger` at `/api/docs`.

---

## 8. Frontend (Task 6) — Next.js pages

1. **Upload** — drag & drop many files, per-file progress.
2. **Documents** — table with live status (polling), current stage, errors, Reprocess button.
3. **Invoice detail** — extracted fields beside the source page (image/text), evidence highlighted, validation issues listed, **inline edit** to correct values.
4. **Review queue** — everything flagged, open and fix in one click.
5. **Cross-verification** — side-by-side mismatches.
6. **Search** — keyword / semantic toggle + filters (supplier, date range, amount range, status).
7. **Dashboard** — totals, success/failure rate, average processing time.

---

## 9. Testing & evaluation (Task 7)

### Automated tests
- **Python (pytest)**: type detection, digital PDF text, OCR on scanned fixture, poor-quality image, multi-page TIFF, XLSX multi-sheet, XLS, CSV (delimiters/encodings), corrupted/encrypted/empty files.
- **NestJS (Jest)**: every validation rule (pass + fail), duplicate detection, grounding check, cross-verification, extraction with mocked LLM responses (bad JSON, timeout, 500), job retry.
- **API e2e (Jest + Supertest)**: upload → status → results → correction → reprocess → search, auth required.
- Test results exported (JUnit/text) into `docs/test-results/`.

### Labeled evaluation dataset
- Python script generates ~50–100 synthetic invoices with known ground truth: digital PDF, scanned (rasterised + noise/blur/rotation), JPG/PNG photos, TIFF, XLSX, CSV, one large multi-invoice PDF, plus deliberately broken invoices (wrong totals, duplicates, missing fields).
- A few public sample invoices labeled by hand.
- `npm run eval` reports **actual measured** numbers:
  - field-level extraction accuracy (per field + overall)
  - document success rate / failure rate
  - average processing time per document and per page (digital vs OCR)
  - validation catch rate on the broken invoices
- Written to `docs/EVALUATION.md` — real numbers only, with dataset description and known weaknesses.

---

## 10. Security & performance

- Files: magic-byte type check, size and page limits, reject macro files / zip bombs, random storage names, private storage, extractor not exposed outside Docker network.
- API: JWT auth, throttling, DTO validation, corrections audited, no stack traces to clients.
- LLM: document text treated as data; API key from env; no document content in logs.
- Speed: page-batched parallel jobs, configurable worker concurrency, separately scalable extractor, embeddings cached by content hash, LLM skipped for clean spreadsheets.

---

## 11. Day-by-day schedule

| Day | Work | Done when |
|---|---|---|
| **1** | Monorepo + Docker Compose; NestJS + Prisma schema/migrations + pgvector; Redis/BullMQ; upload API; Python extractor with PyMuPDF + pandas/openpyxl | Upload a PDF/XLSX → pages/rows stored, status visible via API |
| **2** | OCR path (OpenCV + Tesseract, TIFF, vision fallback); page batching for big PDFs; invoice segmentation; Gemini extraction + zod + grounding check | Scanned PDF and image → structured invoice JSON in DB |
| **3** | Validation rules, duplicates, cross-verification, review queue, corrections, reprocess/retry, keyword + semantic search, Swagger | All APIs in section 7 working |
| **4** | Next.js frontend (all pages); dataset generator; pytest + Jest + e2e tests | Full flow in the browser; tests green |
| **5** | Run evaluation; README, architecture diagram, DB schema diagram, EVALUATION.md, AI disclosure; record walkthrough; final review | All deliverables ready; submitted via Reply All |

If behind, cut in this order: dashboard page → vision fallback → cross-verification UI (keep the API). Never cut tests or the evaluation report.

---

## 12. Deliverables checklist

- [ ] 1. Git repository (clean commits)
- [ ] 2. README + setup (`docker compose up`)
- [ ] 3. Architecture diagram + DB schema (`docs/`)
- [ ] 4. Working backend API + frontend
- [ ] 5. PDF, image, Excel, CSV pipelines
- [ ] 6. Automated tests + test results
- [ ] 7. Evaluation report with measured metrics
- [ ] 8. Recorded walkthrough (5–8 min)
- [ ] 9. AI prompts used in the app + disclosure of AI-assisted development (Claude Code etc.)

## 13. Submission

Reply All to the original email (keep `apply@careguidebd.com`): repo link, walkthrough video link, updated CV, portfolio link (alshahriar.dev).
