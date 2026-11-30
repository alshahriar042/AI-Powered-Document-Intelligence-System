# DocIntel â€” AI-Powered Document Intelligence System

Upload PDFs, scans, photos (JPG/PNG/TIFF) and spreadsheets (XLSX/XLS/CSV). DocIntel reads the text (OCR when needed),
classifies each document (invoice / receipt / other), extracts invoice fields with an LLM **without inventing values**,
validates them, finds duplicates, cross-checks PDFs against other PDFs and Excel ledgers, and makes every document
searchable by keyword and by meaning. Reviewers fix flagged records next to the source page.

**Live:** https://ai.alshahriar.dev

**Measured on a labeled, synthetic dataset (50 files, 88 records):** 99.6% field accuracy, 48/48 document types
correct, 100% document success rate, 0 missed records, every planted error detected, 1 of 73 clean records sent to
review. Details and limits: [docs/EVALUATION.md](docs/EVALUATION.md).

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 (React 19), Tailwind |
| API + worker | NestJS 11 (TypeScript), Prisma, BullMQ on Redis |
| Extractor | Python 3.12 FastAPI: PyMuPDF, Tesseract + OpenCV, pandas / openpyxl / xlrd |
| LLM | Google Gemini (structured JSON output; `gemini-embedding-001` embeddings) |
| Database | PostgreSQL 16 + pgvector (HNSW) |
| Run | Docker Compose |

Docs: [architecture, pipeline, schema](docs/ARCHITECTURE.md) Â· [evaluation](docs/EVALUATION.md) Â·
[AI prompts and AI-assisted development](docs/AI_DISCLOSURE.md) Â· [original plan](docs/PLAN.md) Â·
**[6-page overview PDF](docs/DocIntel-Documentation.pdf)** ([source](docs/OVERVIEW.md))

## Quick start

Needs Docker Desktop (Compose v2) and a Gemini API key (https://aistudio.google.com/apikey).

```bash
cp .env.example .env     # set GEMINI_API_KEY, JWT_SECRET (long random), ADMIN_EMAIL, ADMIN_PASSWORD
docker compose up -d --build
```

- Web: http://localhost:3000 â€” sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` (admin is created on first start).
- Swagger: http://localhost:3001/api/docs (also served by the web app at `/api/docs`, e.g. https://ai.alshahriar.dev/api/docs). Migrations run when the API starts.

| `.env` variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | â€” | required |
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash-lite` / `gemini-3.8-flash` | extraction models (each has its own free daily quota) |
| `GEMINI_RPM` | 30 | LLM requests per minute per worker; raise on a paid tier |
| `JWT_SECRET` | â€” | required; the API refuses to start with a weak one |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | â€” | first user, created when the user table is empty |
| `MAX_UPLOAD_MB` | 50 | per file |
| `PDF_BATCH_PAGES` | 25 | pages per extraction batch for long PDFs |

### Production

Live setup: Cloudflare â†’ nginx (Let's Encrypt) â†’ web on `127.0.0.1:3130`.

```bash
git clone https://github.com/alshahriar042/AI-Powered-Document-Intelligence-System.git /srv/docintel && cd /srv/docintel
cp .env.example .env && chmod 600 .env   # real secrets, PUBLIC_URL, WEB_PORT, POSTGRES_PASSWORD
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

`docker-compose.prod.yml` publishes only the web port on localhost, caps memory (~1.4 GB total) and runs one
document at a time per worker. Update: `git pull`, then the same `up -d --build`. After upgrading from a version
without document-level search, run `... exec api node dist/reindex.js` once (idempotent).

## Using it

| Page | What it does |
|---|---|
| Upload | many files at once, per-file progress and result (accepted / duplicate / rejected) |
| Documents | live status, processing history per stage, preview of every page, reprocess / retry failed |
| Review queue | records with errors or unverified values, with the reason |
| Invoice | fields with confidence and the exact source quote beside the page; edit values / line items (audited, re-validated on save) or accept an issue |
| Cross-checks | the same invoice in two sources, field by field (matched / mismatched / missing) |
| Search | invoices & receipts (filters: supplier, date, amount, status) or all documents (per page); keyword or by meaning |

## API

All routes are under `/api` and need `Authorization: Bearer <token>`, except `health` and `auth/login`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/login` | `{email, password}` â†’ `{accessToken}` |
| POST | `/documents` | multipart, field `files` (up to 50) |
| GET | `/documents?status=` Â· `/documents/:id` | list Â· status + processing history |
| GET | `/documents/:id/pages` Â· `/documents/:id/pages/:n/image` | page text / sheet rows Â· page preview PNG |
| GET | `/documents/:id/invoices` | records with line items and issues |
| POST | `/documents/:id/reprocess` Â· `/jobs/retry-failed` | rerun one document Â· re-queue processing errors |
| GET / PATCH | `/invoices/:id` | record + issues + corrections + cross-checks Â· correction / `resolve_issue_ids` |
| GET | `/review-queue` Â· `/cross-verifications?status=` Â· `/stats` | review list Â· cross-checks Â· counts, rates, timings |
| GET | `/search?q=&mode=keyword\|semantic&scope=records\|documents&â€¦` | records with field filters, or documents per page with type / format / status filters |

```bash
TOKEN=$(curl -s localhost:3001/api/auth/login -H 'content-type: application/json' \
  -d '{"email":"admin@docintel.local","password":"â€¦"}' | jq -r .accessToken)
curl -s -H "Authorization: Bearer $TOKEN" -F files=@invoice.pdf -F files=@ledger.xlsx localhost:3001/api/documents
```

## Tests

| Suite | Command | Result |
|---|---|---|
| Extractor (pytest): PDF, OCR (skewed, noisy, rotated, ruled tables), TIFF, XLSX, CSV, corrupted / encrypted / empty, previews | `docker compose run --rm -u root -v "$PWD/services/extractor/tests:/app/tests" extractor python -m pytest tests` | 21 passed |
| API (Jest): file types, grounding, segmentation, sheet mapping, classification, validation, duplicate keys, cross-checks, search rows | `cd apps/api && npm ci && npx prisma generate && npx jest` | 48 passed |
| End-to-end on the real stack + real LLM | `python scripts/smoke.py`, `smoke_extract.py`, `smoke_day3.py`, `smoke_web.py`, `smoke_review_fixes.py` | all pass |
| Evaluation | `python eval/generate.py && python eval/run.py` | [EVALUATION.md](docs/EVALUATION.md) |

Saved outputs: [docs/test-results/](docs/test-results/). Python scripts need `pip install requests pymupdf openpyxl pillow`.

## Layout

```
apps/api            NestJS API + BullMQ worker, Prisma schema + migrations
apps/web            Next.js frontend + same-origin API proxy
services/extractor  Python: text, OCR, spreadsheets, page previews
eval/               dataset generator, evaluation runner, OCR experiment
scripts/            end-to-end smoke tests
docs/               architecture, evaluation, AI disclosure, plan, test results
```

## Known limitations

- The evaluation data is synthetic; real invoices (complex layouts, stamps, Bangla) will score lower.
- One free-tier Gemini key limits throughput (â‰¥ ~35 min for 1000 invoices); raise `GEMINI_RPM`, add workers.
- OCR can misread `I` / `0` / `O` in numbers with high confidence; duplicate and cross-check matching fold these, but a
  lone scan with such a misread is not flagged.
- Low-confidence OCR pages go to review; a vision-model re-read is not implemented.
- A streaked white-on-dark table header on a poor scan may not be read (the cells below are).
- "Missing in other source" is computed when a record is (re)validated, so a document uploaded before its ledger is
  only marked after reprocessing or a correction.
