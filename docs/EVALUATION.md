# Evaluation report

All numbers below were **measured** on the running system (Docker Compose, one worker, Gemini free-tier key,
`GEMINI_MODEL=gemini-3.1-flash-lite`, `GEMINI_RPM=30`) on 2026-11-29 with `python eval/run.py`.
Raw output: `eval/results/results.json`.

## Dataset

`python eval/generate.py --seed 42` builds a labeled dataset with exact ground truth, including the document type
each file must be classified as:

| Source | Files | Records | Expected type | Notes |
|---|---:|---:|---|---|
| Digital PDF | 12 | 12 | invoice | 4 date formats, 4 number labels ("Invoice No:", "Invoice #", "Bill No:" …), BDT/USD/EUR |
| Scanned PDF | 8 | 8 | invoice | rasterised, JPEG-compressed, rotated ±2.5°, speckle noise |
| Phone-photo JPG | 5 | 5 | invoice | rotation, blur, low contrast, noise, JPEG quality 60 |
| PNG | 4 | 4 | invoice | clean exports |
| Multi-page TIFF | 1 | 2 | invoice | one invoice per frame |
| Long multi-invoice PDF | 1 | 20 | invoice | invoices back to back, ~25% split over two pages |
| Broken invoices | 6 | 6 | invoice | 4 with a wrong printed total, 2 with no invoice number |
| Re-sent duplicates | 2 | 2 | invoice | same invoice, different file |
| XLSX ledger (2 sheets) | 1 | 20 | invoice | one row deliberately disagrees with its PDF |
| CSV ledger (`;`) | 1 | 5 | invoice | rows with no matching document |
| Receipts | 4 | 4 | receipt | 2 digital, 2 phone photos; half print no receipt number |
| Non-invoice documents | 3 | 0 | other | a letter, meeting minutes (image), a staff directory — fictional content |
| Corrupted / empty | 2 | 0 | — | must fail cleanly |
| **Total** | **50** | **88** | | |

Upload order mirrors real use: documents first, then the re-sent copies and the ledgers.

## Results

### Document classification (invoice / receipt / other)

| Metric | Result |
|---|---:|
| Document type correct | **48/48** |
| Non-invoice documents that produced no record (and were marked completed) | **3/3** |
| Receipts recognised as receipts | 4/4 |

### Extraction accuracy (field level, 88 records × 8 fields = 704 values)

| Field | Accuracy |
|---|---:|
| invoice_number (receipt number for receipts; `null` when none is printed) | 96.6% (85/88) |
| invoice_date | 100% |
| supplier_name | 100% |
| customer_name (incl. correctly `null` when absent) | 100% |
| subtotal | 100% |
| tax | 100% |
| total | 100% |
| currency | 100% |
| **Overall** | **99.6%** (701/704) |

By source: digital PDF 100%, scanned PDF 96.9%, photo JPG 100%, PNG 100%, TIFF 100%, multi-invoice PDF 100%,
spreadsheets 100%, receipts 96.9%.

Line items (155 lines): **amounts 100% correct**; description exact match 91.0%; 98.7% if spaces inside descriptions
are ignored (OCR sometimes drops a space: "Deliverycharge").

Records missed: **0**. Invented extra records: **0**.

The 3 wrong values are all OCR misreads in a number on a scan or photo: `S!-20260014` and `S!I-20260019` (letter I),
`ROOO65` (zeros read as O). None was flagged for review, because OCR confidence was high and the value really is in
the (mis-read) text. Cross-verification catches such cases when a ledger row exists (matching folds O/0 and I/1);
these three were not in a ledger.

### Search over all documents

| Check | Result |
|---|---:|
| Non-invoice document found by an exact phrase (keyword, scope = documents) | 3/3 |
| Non-invoice document in the top 3 for a description of its content (semantic) | 3/3 |

### Documents

| Metric | Value |
|---|---:|
| Document success rate (valid files processed) | **100%** (48/48) |
| Document failure rate | **0%** |
| Corrupted / empty files rejected cleanly | 2/2 (`corrupted` error code; empty file rejected at upload) |

### Validation

| Planted problem | Detected |
|---|---:|
| Wrong total (subtotal + tax ≠ total) | 4/4 |
| Missing invoice number | 2/2 |
| Duplicate invoice (re-sent copy) | 2/2 |
| PDF ↔ Excel mismatch (both sides flagged) | 2/2 |
| Ledger row with no document | 5/5 |
| **Clean records wrongly sent to review** | **1/73** |

Receipts without a printed number are not flagged (the number is optional for receipts). The one false review: in
`scanned_04.pdf` the model returned a line-item unit price that the grounding check could not find in the OCR text, so
it was nulled and flagged — the intended behaviour when a value cannot be verified.

### Processing time

| | Mean | Notes |
|---|---:|---|
| Per document (all) | 13.6 s | median 10.0 s |
| Digital PDF (1 invoice) | 17.7 s | dominated by LLM latency + embeddings |
| Scanned PDF | 7.5 s | |
| Phone photo | 9.6 s | |
| Receipt | 12.0 s | |
| Non-invoice document | 7.9 s | |
| XLSX (20 rows) | 6.1 s | header mapping, no LLM; includes indexing |
| CSV (5 rows) | 4.1 s | |
| 20-invoice PDF | 63.0 s | ≈ 3.2 s per invoice |
| Whole dataset, wall clock | 352.0 s | 50 files, 1 worker |

Times depend heavily on Gemini latency at the moment of the run (digital PDFs were slower than scans in this run
only because of LLM response times; OCR itself takes 1–3 s per page).

## How the numbers changed during development

The first full run scored **97.0%** overall and **76.6%** on scanned PDFs, missed one invoice entirely (a scan
OCR'd to an empty page) and sent 5/68 clean invoices to review. Measuring OCR settings on the dataset
(`eval/ocr_experiment.py`) showed the deskew step was breaking anti-aliased glyphs (spaces inside numbers, `S}` for
`SI`, one blank page):

| OCR setting | Ground-truth values found verbatim in OCR text |
|---|---:|
| Old: always-OSD + Otsu + deskew, psm 3 | 84.2% |
| Otsu, no deskew, psm 3 | 94.7% |
| Grayscale, psm 3 / psm 4 | 97.4% |
| Grayscale, psm 6 | 98.7% (one value more than psm 4) |

After switching to grayscale + psm 4 the invoice-only dataset scored 99.7% (with `gemini-3.5-flash-lite`). Adding
document classification, receipts and non-invoice documents, the full dataset above scores 99.6% with
`gemini-3.1-flash-lite` (the earlier model's free daily quota was used up by development runs).

## Limits — read before trusting these numbers

- **The dataset is synthetic.** Layouts are simple single-column text, fonts are clean, and the generator avoids
  ambiguous dates (day ≥ 13). Real supplier invoices (tables, logos, stamps, handwriting, multi-column layouts,
  Bangla text) will score lower. A sample of real, hand-labeled invoices is the next step.
- **Small sample**: 88 records, 3 non-invoice documents. One error moves a per-field number by ~1.1 points.
- **Free-tier quota**: each Gemini model allows 500 requests per day on the free tier; a full evaluation uses about
  70 generation calls plus embeddings. Production use needs a paid key.
- **Throughput is bound by the LLM rate limit**, not by the code: at `GEMINI_RPM=30`, each invoice needs at least
  one 2-second slot, so a 1000-page PDF with ~1000 invoices takes at least ~35 minutes on one free-tier key. Raise
  `GEMINI_RPM` on a paid tier and add workers; OCR scales separately with more `extractor` replicas.
- Semantic document search embeds the first 2000 characters of each page; keyword search covers the full text.
- **XLS** parsing (xlrd) is implemented but not in the dataset (no maintained library writes `.xls`).
- Timings come from a single development machine (Windows 11, Docker Desktop, 6 GB RAM for WSL) and include Gemini
  network latency.

## Reproduce

```bash
python eval/generate.py          # writes eval/dataset/ (deterministic, seed 42)
# start from an empty database for comparable numbers, then:
python eval/run.py               # uploads, waits, scores -> eval/results/results.json
python eval/run.py --score-only  # re-score the last run without uploading
```
