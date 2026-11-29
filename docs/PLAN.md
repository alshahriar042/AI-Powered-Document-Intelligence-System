# Build plan (5 days)

Goal: a working, tested system on the task's suggested stack, with measured (not estimated) metrics.
What was actually built is in the [README](../README.md) and [ARCHITECTURE.md](ARCHITECTURE.md); differences from
this plan are listed at the end.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js + Tailwind | suggested stack |
| API + jobs | NestJS + BullMQ on Redis | modules, DTO validation, guards; retries, backoff, concurrency |
| Extraction | Python FastAPI: PyMuPDF, Tesseract + OpenCV, Pillow, pandas / openpyxl / xlrd | OCR and spreadsheets are strongest in Python |
| LLM | Gemini (JSON schema output, `gemini-embedding-001`) | structured output, low cost |
| Data | PostgreSQL 16 + pgvector, Prisma | relational data, JSONB, full-text and vectors in one DB |
| Run | Docker Compose: web, api, worker, extractor, postgres, redis | one command |

## Pipeline

Upload (magic-byte type, SHA-256, random name) → split long PDFs into 25-page batches → extract text / OCR / sheet rows
→ group pages into invoices → LLM extraction with JSON schema → grounding check (value must be in the text, else null
+ flag) → validation → cross-verification (PDF ↔ PDF, PDF ↔ Excel) → keyword + vector index → `completed`,
`needs_review` or `failed`. Every stage logged; jobs retried with backoff; failed jobs can be re-queued.

## Schedule

| Day | Work | Done when |
|---|---|---|
| 1 | Docker Compose, NestJS + Prisma + pgvector, BullMQ, upload API, extractor (PDF, spreadsheets) | upload → pages/rows stored, status via API |
| 2 | OCR, page batching, segmentation, Gemini extraction + zod + grounding | scan or photo → invoice JSON in DB |
| 3 | validation, duplicates, cross-checks, review queue, corrections, reprocess, search, Swagger | all APIs working |
| 4 | Next.js pages, dataset generator, pytest + Jest + end-to-end tests | full flow in the browser, tests green |
| 5 | evaluation, docs, walkthrough video | deliverables ready |

## Deliverables

Repository · README + setup · architecture and schema diagrams · backend + frontend · PDF, image, Excel, CSV
pipelines · tests + saved results · evaluation report · walkthrough video · AI prompts + AI-assistance disclosure.
Submitted by Reply All to the original email (keeping `apply@careguidebd.com`).

## Plan vs. built

| Planned | Built |
|---|---|
| OCR with deskew, threshold, always auto-rotate | measured worse (84.2% vs 97.4%): grayscale + psm 4, rotation only when the first read is poor |
| LLM vision re-read of low-confidence OCR pages | not built; such pages go to review |
| LLM for messy spreadsheets | not built; sheets are mapped by headers only |
| API e2e with Jest + Supertest | Python scripts against the real running stack (`scripts/smoke*.py`) |
| Invoices only | added document classification (invoice / receipt / other) and search over all documents |
