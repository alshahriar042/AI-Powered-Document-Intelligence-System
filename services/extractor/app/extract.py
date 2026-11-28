"""File -> text/rows. Stateless: no database, no LLM. Errors are ExtractionError with a stable code."""
import csv
import io
from pathlib import Path

import fitz  # PyMuPDF
import pandas as pd
from PIL import Image, UnidentifiedImageError

# A page with fewer characters than this is treated as scanned and needs OCR.
MIN_TEXT_CHARS = 20
MAX_SHEET_ROWS = 50_000


class ExtractionError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _open_pdf(path: Path) -> fitz.Document:
    try:
        doc = fitz.open(path)
    except Exception as e:
        raise ExtractionError("corrupted", f"PDF cannot be opened: {e}")
    if doc.needs_pass:
        raise ExtractionError("encrypted", "PDF is password protected")
    if doc.page_count == 0:
        raise ExtractionError("empty", "PDF has no pages")
    return doc


def inspect(path: Path, kind: str) -> dict:
    if kind == "pdf":
        with _open_pdf(path) as doc:
            return {"pages": doc.page_count}
    if kind == "image":
        return {"pages": _image_frames(path)}
    if kind in ("xlsx", "xls", "csv"):
        return {"sheets": [s["sheet"] for s in extract_sheets(path, kind)]}
    raise ExtractionError("unsupported", f"Unsupported kind: {kind}")


def extract_pdf(path: Path, page_from: int, page_to: int) -> list[dict]:
    """Pages are 1-based and inclusive."""
    out = []
    with _open_pdf(path) as doc:
        last = min(page_to, doc.page_count)
        for n in range(page_from, last + 1):
            try:
                text = doc.load_page(n - 1).get_text("text").strip()
            except Exception as e:  # one bad page must not fail the batch
                out.append({"page": n, "text": "", "method": "text", "needs_ocr": False, "error": str(e)})
                continue
            out.append({"page": n, "text": text, "method": "text", "needs_ocr": len(text) < MIN_TEXT_CHARS})
    return out


def _image_frames(path: Path) -> int:
    try:
        with Image.open(path) as im:
            im.verify()
        with Image.open(path) as im:
            return getattr(im, "n_frames", 1)
    except (UnidentifiedImageError, OSError) as e:
        raise ExtractionError("corrupted", f"Image cannot be read: {e}")


def extract_image(path: Path) -> list[dict]:
    # Text comes from OCR (Day 2); here we only validate and list the frames (multi-page TIFF).
    return [{"page": n, "text": "", "method": "ocr", "needs_ocr": True} for n in range(1, _image_frames(path) + 1)]


def _read_csv(path: Path) -> pd.DataFrame:
    raw = path.read_bytes()
    if not raw.strip():
        raise ExtractionError("empty", "CSV file is empty")
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    try:
        delimiter = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|").delimiter
    except csv.Error:
        delimiter = ","
    try:
        return pd.read_csv(io.StringIO(text), sep=delimiter, dtype=str, keep_default_na=False, nrows=MAX_SHEET_ROWS)
    except Exception as e:
        raise ExtractionError("corrupted", f"CSV cannot be parsed: {e}")


def extract_sheets(path: Path, kind: str) -> list[dict]:
    if kind == "csv":
        frames = {"csv": _read_csv(path)}
    else:
        engine = "openpyxl" if kind == "xlsx" else "xlrd"
        try:
            frames = pd.read_excel(path, sheet_name=None, dtype=str, engine=engine, keep_default_na=False)
        except Exception as e:
            raise ExtractionError("corrupted", f"Spreadsheet cannot be opened: {e}")
    sheets = []
    for name, df in frames.items():
        df = df.dropna(how="all").head(MAX_SHEET_ROWS)
        df.columns = [str(c).strip() for c in df.columns]
        rows = df.to_dict(orient="records")
        sheets.append({"sheet": str(name), "columns": list(df.columns), "rows": rows, "row_count": len(rows)})
    if not any(s["row_count"] for s in sheets):
        raise ExtractionError("empty", "Spreadsheet has no data rows")
    return sheets
