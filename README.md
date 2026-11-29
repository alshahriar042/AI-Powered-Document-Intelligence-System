# DocIntel — AI-Powered Document Intelligence System

Upload business documents (PDF, scanned PDF, JPG, PNG, TIFF, XLSX, XLS, CSV). The system extracts the
text (OCR where needed), pulls out invoice fields with an LLM **without inventing values**, validates the numbers,
finds duplicates, cross-checks PDFs against other PDFs and Excel ledgers, and makes everything searchable by keyword
and by meaning. Reviewers fix flagged invoices in a web UI next to the source page.

**Measured on a labeled dataset (50 files: invoices, receipts, ledgers, non-invoice documents):** 99.6% field accuracy, 48/48 document types correct, 100% document success rate,
0 missed records, every planted error detected, 1 of 73 clean records sent to review.
See [docs/EVALUATION.md](docs/EVALUATION.md) — including its limits.

| | |
|---|---|
| Frontend | Next.js 15 (React 19) + Tailwind |
| API + worker | NestJS 11 (TypeScript), BullMQ on Redis, Prisma |
| Extraction service | Python 3.12 FastAPI: PyMuPDF, Tesseract + OpenCV, pandas / openpyxl / xlrd |
| LLM | Google Gemini (structured JSON output, embeddings) |
| Database / vectors | PostgreSQL 16 + pgvector (HNSW) |
| Run | Docker Compose |

Architecture, pipeline, database schema and design decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
Prompts and AI-assisted development: [docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md).

## Quick start

Requirements: Docker Desktop (Compose v2), a Gemini API key (https://aistudio.google.com/apikey).

```bash
cp .env.example .env
# edit .env: GEMINI_API_KEY, JWT_SECRET (long random string), ADMIN_EMAIL, ADMIN_PASSWORD
docker compose up -d --build
```

- Web app: http://localhost:3000 — sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` (the admin is created on first start)
- API docs (Swagger): http://localhost:3001/api/docs
- Database migrations run automatically when the API starts.

### Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | — | required |
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash-lite` / `gemini-3.8-flash` | extraction models (each has its own free daily quota) |
| `GEMINI_RPM` | 30 | requests per minute per worker; raise on a paid tier |
| `JWT_SECRET` | — | required |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | — | first user, created when the user table is empty |
| `MAX_UPLOAD_MB` | 50 | per file |
| `PDF_BATCH_PAGES` | 25 | pages per extraction request for long PDFs |

### Production (shared server behind nginx)

Live demo: https://ai.alshahriar.dev (Cloudflare → nginx with Let's Encrypt → web on `127.0.0.1:3130`).

```bash
git clone https://github.com/alshahriar042/AI-Powered-Document-Intelligence-System.git /srv/docintel && cd /srv/docintel
cp .env.example .env && chmod 600 .env   # set real secrets, PUBLIC_URL, WEB_PORT, POSTGRES_PASSWORD
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

`docker-compose.prod.yml` publishes only the web port on localhost (nothing else leaves the Docker network),
caps memory per container (~1.4 GB total) and runs one document at a time per worker. Update with
`git pull && docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`.
After upgrading from a version without document-level search, run
`docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api node dist/reindex.js` once (idempotent;
backfills spreadsheet text and page embeddings for documents processed earlier).

## Using it

1. **Upload** — drag in many files; each gets its own progress bar and result (accepted / duplicate file / rejected).
2. **Documents** — live status and processing history per stage; reprocess or retry failed jobs.
3. **Review queue** — invoices with errors or unverified values, with the reason.
4. **Invoice** — fields with confidence and the exact quote they came from, next to a preview of the source page;
   edit values or line items (audited, re-validated on save) or accept an issue as checked.
5. **Cross-checks** — the same invoice in two sources, field by field.
6. **Search** — keyword (number, supplier, any word in the document) or semantic ("office furniture bought in
   October"), with supplier / date / amount / status filters.

## API

All routes are under `/api` and need `Authorization: Bearer <token>` except `health` and `auth/login`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/login` | `{email, password}` → `{accessToken}` |
| POST | `/documents` | multipart, field `files` (up to 50) |
| GET | `/documents?status=` | list |
| GET | `/documents/:id` | status + processing history |
| GET | `/documents/:id/pages` · `/documents/:id/pages/:n/image` | extracted text/rows · page preview PNG |
| GET | `/documents/:id/invoices` | extracted invoices with line items and issues |
| POST | `/documents/:id/reprocess` | run again from scratch |
| POST | `/jobs/retry-failed` | re-queue documents that failed with a processing error |
| GET | `/invoices/:id` | invoice + issues + corrections + cross-checks |
| PATCH | `/invoices/:id` | manual correction / `resolve_issue_ids` |
| GET | `/review-queue` | invoices needing review |
| GET | `/cross-verifications?status=` | matched / mismatched / missing |
| GET | `/search?q=&mode=keyword\|semantic&scope=records\|documents&…` | records: invoices/receipts with supplier/date/amount/status filters · documents: any processed document, per page, with type/format/status filters |
| GET | `/stats` | counts, success/failure rate, average processing time |

Example:

```bash
TOKEN=$(curl -s localhost:3001/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"admin@docintel.local","password":"…"}' | jq -r .accessToken)
curl -s -H "Authorization: Bearer $TOKEN" -F files=@invoice.pdf -F files=@ledger.xlsx localhost:3001/api/documents
```

## Tests

| Suite | Command | Result |
|---|---|---|
| Extractor (pytest): PDF, OCR incl. skewed/noisy/rotated scans, TIFF, XLSX, CSV encodings/delimiters, corrupted/encrypted/empty files, previews | `docker compose run --rm -u root -v "$PWD/services/extractor/tests:/app/tests" extractor python -m pytest tests` | 19 passed |
| API unit (Jest): file-type detection, grounding, segmentation, sheet mapping, review reasons, validation rules, duplicate keys, cross-check comparison | `cd apps/api && npm ci && npx prisma generate && npx jest` | 30 passed |
| End-to-end, real stack + real LLM | `python scripts/smoke.py` (formats, batching, failures) · `smoke_extract.py` (field values) · `smoke_day3.py` (auth, validation, duplicates, cross-checks, review, corrections, search, stats) · `smoke_web.py` (web proxy, cookie session, preview, correction) | all pass |
| Evaluation | `python eval/generate.py && python eval/run.py` | [docs/EVALUATION.md](docs/EVALUATION.md) |

Saved outputs: [docs/test-results/](docs/test-results/). The Python scripts need `pip install requests pymupdf openpyxl pillow`.

## Project layout

```
apps/api            NestJS API + BullMQ worker (src/main.ts, src/worker.ts), Prisma schema + migrations
apps/web            Next.js frontend and same-origin API proxy
services/extractor  Python FastAPI: text, OCR, spreadsheets, page previews
eval/               dataset generator, evaluation runner, OCR settings experiment
scripts/            end-to-end smoke tests
docs/               architecture, evaluation, AI disclosure, test results
```

## Known limitations

- Evaluation data is synthetic; real invoices with complex layouts, stamps or Bangla text will score lower.
- Throughput on one free-tier Gemini key is limited by its rate limit (~35 min minimum for 1000 invoices); raise
  `GEMINI_RPM` and add `worker` / `extractor` replicas for more.
- OCR can misread `I` / `0` / `O` in invoice numbers with high confidence; duplicate and cross-check matching fold
  these characters, but a standalone scan with such a misread is not flagged.
- Low-confidence OCR pages are flagged for review; a vision-model re-read of those pages is not implemented.
- "Missing in other source" is computed when an invoice's document is (re)validated, so documents uploaded before a
  ledger are only marked after they are reprocessed or corrected.
