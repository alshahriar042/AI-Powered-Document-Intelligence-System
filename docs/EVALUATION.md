# Evaluation report

All numbers were **measured** with `python eval/run.py` on 2026-11-29: Docker Compose, one worker, Gemini free-tier
key, `GEMINI_MODEL=gemini-3.1-flash-lite`, `GEMINI_RPM=30`. Raw output: `eval/results/results.json`.

## Dataset

`python eval/generate.py --seed 42` builds a synthetic dataset with exact ground truth, including each file's
expected document type.

| Source | Files | Records | Type | Notes |
|---|---:|---:|---|---|
| Digital PDF | 12 | 12 | invoice | 4 date formats, 4 number labels, BDT/USD/EUR |
| Scanned PDF | 8 | 8 | invoice | rasterised, JPEG-compressed, rotated ±2.5°, speckle noise |
| Phone-photo JPG | 5 | 5 | invoice | rotation, blur, low contrast, noise, JPEG quality 60 |
| PNG | 4 | 4 | invoice | clean exports |
| Multi-page TIFF | 1 | 2 | invoice | one invoice per frame |
| Multi-invoice PDF | 1 | 20 | invoice | back to back, ~25% split over two pages |
| Broken invoices | 6 | 6 | invoice | 4 wrong printed totals, 2 without a number |
| Re-sent duplicates | 2 | 2 | invoice | same invoice, different file |
| XLSX ledger (2 sheets) | 1 | 20 | invoice | one row disagrees with its PDF |
| CSV ledger (`;`) | 1 | 5 | invoice | rows with no matching document |
| Receipts | 4 | 4 | receipt | 2 digital, 2 photos; half print no receipt number |
| Non-invoice documents | 3 | 0 | other | letter, meeting minutes (image), staff directory; fictional |
| Corrupted / empty | 2 | 0 | — | must fail cleanly |
| **Total** | **50** | **88** | | |

Upload order: documents first, then re-sent copies and ledgers.

## Results

| Classification | Result |
|---|---:|
| Document type correct | **48/48** |
| Non-invoice documents with no record, marked completed | 3/3 |
| Receipts recognised as receipts | 4/4 |

| Field (88 records × 8 fields = 704 values) | Accuracy |
|---|---:|
| invoice_number (receipt number for receipts; `null` when none printed) | 96.6% (85/88) |
| invoice_date, supplier_name, customer_name, subtotal, tax, total, currency | 100% each |
| **Overall** | **99.6%** (701/704) |

- By source: scanned PDF 96.9%, receipts 96.9%, all other sources 100%.
- Line items (155): amounts 100%; descriptions 91.0% exact, 98.7% ignoring spaces (OCR drops some: "Deliverycharge").
- Records missed: **0**. Invented records: **0**.
- The 3 wrong values are OCR misreads on scans/photos (`S!-20260014`, `S!I-20260019`, `ROOO65`). They were not
  flagged: OCR confidence was high and the value is in the misread text. Cross-verification would catch them if a
  ledger row existed (matching folds O/0 and I/1).

| Search over all documents | Result |
|---|---:|
| Non-invoice document found by an exact phrase (keyword) | 3/3 |
| Non-invoice document in the top 3 for a description of its content (semantic) | 3/3 |

| Documents | Result |
|---|---:|
| Success rate (valid files) | **100%** (48/48) |
| Failure rate | **0%** |
| Corrupted / empty rejected cleanly | 2/2 (`corrupted` error code; empty file rejected at upload) |

| Validation: planted problem | Detected |
|---|---:|
| Wrong total | 4/4 |
| Missing invoice number | 2/2 |
| Duplicate (re-sent copy) | 2/2 |
| PDF ↔ Excel mismatch (both sides flagged) | 2/2 |
| Ledger row with no document | 5/5 |
| **Clean records wrongly sent to review** | **1/73** |

Receipts without a number are not flagged (optional for receipts). The one false review: in `scanned_04.pdf` a line
item's unit price could not be found in the OCR text, so it was nulled and flagged, which is the intended behaviour.

| Processing time | Mean |
|---|---:|
| Per document (all) | 20.8 s (median 11.0 s) |
| Digital PDF / PNG / scanned PDF / photo / TIFF | 21.2 / 22.8 / 12.8 / 12.4 / 10.5 s |
| Receipt / non-invoice document | 6.4 / 6.5 s |
| XLSX (20 rows) / CSV (5 rows), no LLM | 4.0 / 3.9 s |
| 20-invoice PDF | 274.4 s (≈ 13.7 s per invoice) |
| Whole dataset, wall clock, 1 worker | 577.7 s |

Times depend mostly on Gemini latency on a free-tier key during the run (the per-type times vary from run to run;
an earlier run of the same dataset took 352 s in total). OCR itself takes 1–3 s per page; spreadsheets, which need
no LLM call, take about 4 s.

## What changed during development

The first run scored **97.0%** overall and **76.6%** on scans, missed one invoice (a scan OCR'd to an empty page) and
sent 5/68 clean invoices to review. `eval/ocr_experiment.py` showed the deskew step was breaking glyphs:

| OCR setting | Ground-truth values found verbatim |
|---|---:|
| Old: always-OSD + Otsu + deskew, psm 3 | 84.2% |
| Otsu, no deskew, psm 3 | 94.7% |
| Grayscale, psm 3 / psm 4 | 97.4% |
| Grayscale, psm 6 | 98.7% (one value more than psm 4) |

With grayscale + psm 4 the invoice-only dataset scored 99.7% (`gemini-3.5-flash-lite`). With classification,
receipts and non-invoice documents added, the full dataset scores 99.6% on `gemini-3.1-flash-lite` (the first model's
free daily quota was used up).

## Limits

- **Synthetic data:** simple single-column layouts, clean fonts, no ambiguous dates (day ≥ 13). Real invoices (tables,
  logos, stamps, handwriting, Bangla) will score lower. Next step: hand-labeled real invoices.
- **Small sample:** 88 records, 3 non-invoice documents; one error moves a field score by ~1.1 points.
- **Free tier:** 500 requests per model per day; one evaluation uses ~70 generation calls plus embeddings.
- **Throughput is bound by the LLM rate limit:** at 30 RPM, ~1000 invoices take at least ~35 minutes on one key.
- Semantic document search embeds the first 2000 characters per page; keyword search covers the full text.
- XLS (xlrd) is implemented but not in the dataset (no maintained library writes `.xls`).
- Timings: one machine (Windows 11, Docker Desktop, 6 GB RAM for WSL), including Gemini network latency.

## Reproduce

```bash
python eval/generate.py          # eval/dataset/ (deterministic, seed 42)
python eval/run.py               # start from an empty database; uploads, waits, scores
python eval/run.py --score-only  # re-score the last run
```
