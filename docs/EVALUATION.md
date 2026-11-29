# Evaluation report

All numbers below were **measured** on the running system (Docker Compose, one worker, Gemini free-tier key,
`GEMINI_RPM=30`) on 2026-11-29 with `python eval/run.py`. Raw output: `eval/results/results.json`.

## Dataset

`python eval/generate.py --seed 42` builds a labeled dataset with exact ground truth:

| Source | Files | Invoices | Notes |
|---|---:|---:|---|
| Digital PDF | 12 | 12 | 4 date formats, 4 number labels ("Invoice No:", "Invoice #", "Bill No:" …), BDT/USD/EUR |
| Scanned PDF | 8 | 8 | rasterised, JPEG-compressed, rotated ±2.5°, speckle noise |
| Phone-photo JPG | 5 | 5 | rotation, blur, low contrast, noise, JPEG quality 60 |
| PNG | 4 | 4 | clean exports |
| Multi-page TIFF | 1 | 2 | one invoice per frame |
| Long multi-invoice PDF | 1 | 20 | invoices back to back, ~25% split over two pages |
| Broken invoices | 6 | 6 | 4 with a wrong printed total, 2 with no invoice number |
| Re-sent duplicates | 2 | 2 | same invoice, different file |
| XLSX ledger (2 sheets) | 1 | 20 | one row deliberately disagrees with its PDF |
| CSV ledger (`;`) | 1 | 5 | rows with no matching document |
| Corrupted / empty | 2 | 0 | must fail cleanly |
| **Total** | **43** | **84** | |

Upload order mirrors real use: documents first, then the re-sent copies and the ledgers.

## Results

### Extraction accuracy (field level, 84 invoices × 8 fields = 672 values)

| Field | Accuracy |
|---|---:|
| invoice_number | 97.6% (82/84) |
| invoice_date | 100% |
| supplier_name | 100% |
| customer_name (incl. correctly `null` when absent) | 100% |
| subtotal | 100% |
| tax | 100% |
| total | 100% |
| currency | 100% |
| **Overall** | **99.7%** (670/672) |

By source: digital PDF 100%, scanned PDF 96.9%, photo JPG 100%, PNG 100%, TIFF 100%, multi-invoice PDF 100%,
spreadsheets 100%.

Line items (143 lines): **amounts 100% correct**; description exact match 91.6%; 100% if spaces inside descriptions
are ignored (OCR sometimes drops a space: "Deliverycharge").

Invoices missed: **0**. Invented extra invoices: **0**.

The 2 wrong values are both OCR misreads of the letter **I** in a scanned invoice number (`S!-20260014`,
`S!I-20260019`). Neither was flagged for review, because the OCR confidence was high and the value really is in the
(mis-read) text. Cross-verification would catch them when a ledger row exists for the invoice; here those two
invoices were not in the ledger.

### Documents

| Metric | Value |
|---|---:|
| Document success rate (valid files processed) | **100%** (41/41) |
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
| **Clean invoices wrongly sent to review** | **1/69** |

The one false review: in `scanned_04.pdf` the model returned a line-item unit price that the grounding check could
not find in the OCR text, so it was nulled and flagged — the intended behaviour when a value cannot be verified.

### Processing time

| | Mean | Notes |
|---|---:|---|
| Per document (all) | 15.6 s | median 8.0 s |
| Digital PDF (1 invoice) | 8.1 s | dominated by the LLM call + embedding |
| Scanned PDF | 13.4 s | + OCR |
| Phone photo | 16.4 s | |
| XLSX (20 rows) | 3.8 s | header mapping, no LLM |
| CSV (5 rows) | 1.0 s | |
| 20-invoice PDF | 165.9 s | ≈ 8.3 s per invoice |
| Whole dataset, wall clock | 372.5 s | 43 files, 1 worker |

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

After switching to grayscale + psm 4 (orientation detection only as a fallback) the run above was made:
99.7% overall, 96.9% on scans, 0 missed, 1/69 false reviews, and mean time per document fell from 22.4 s to 15.6 s.

## Limits — read before trusting these numbers

- **The dataset is synthetic.** Layouts are simple single-column text, fonts are clean, and the generator avoids
  ambiguous dates (day ≥ 13). Real supplier invoices (tables, logos, stamps, handwriting, multi-column layouts,
  Bangla text) will score lower. A sample of real, hand-labeled invoices is the next step.
- **Small sample**: 84 invoices. One error moves a per-field number by ~1.2 points.
- **Throughput is bound by the LLM rate limit**, not by the code: at `GEMINI_RPM=30`, each invoice needs at least
  one 2-second slot, so a 1000-page PDF with ~1000 invoices takes at least ~35 minutes on one free-tier key. Raise
  `GEMINI_RPM` on a paid tier and add workers; OCR scales separately with more `extractor` replicas.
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
