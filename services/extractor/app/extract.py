"""File -> text/rows. Stateless: no database, no LLM. Errors are ExtractionError with a stable code."""
import csv
import io
from pathlib import Path

import fitz  # PyMuPDF
import pandas as pd
from PIL import Image, ImageOps, UnidentifiedImageError

from .ocr import ocr_image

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


OCR_DPI = 300
# Below this mean word confidence the page is flagged so the API can try a vision model / manual review.
LOW_OCR_CONFIDENCE = 60.0


def _ocr_result(page: int, img: Image.Image) -> dict:
    text, conf = ocr_image(img)
    return {"page": page, "text": text, "method": "ocr", "ocr_confidence": conf,
            "needs_ocr": False, "low_confidence": conf < LOW_OCR_CONFIDENCE or len(text) < MIN_TEXT_CHARS}


def extract_pdf(path: Path, page_from: int, page_to: int) -> list[dict]:
    """Pages are 1-based and inclusive. Pages without a text layer are rendered and OCR'd."""
    out = []
    with _open_pdf(path) as doc:
        last = min(page_to, doc.page_count)
        for n in range(page_from, last + 1):
            try:
                page = doc.load_page(n - 1)
                text = page.get_text("text").strip()
                if len(text) >= MIN_TEXT_CHARS:
                    out.append({"page": n, "text": text, "method": "text", "needs_ocr": False})
                    continue
                pix = page.get_pixmap(dpi=OCR_DPI)
                img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                out.append(_ocr_result(n, img))
            except Exception as e:  # one bad page must not fail the batch
                out.append({"page": n, "text": "", "method": "text", "needs_ocr": False, "error": str(e)})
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
    """JPG/PNG and every frame of a multi-page TIFF go through OCR."""
    frames = _image_frames(path)
    out = []
    with Image.open(path) as im:
        for i in range(frames):
            try:
                im.seek(i)
                out.append(_ocr_result(i + 1, ImageOps.exif_transpose(im.copy())))
            except Exception as e:
                out.append({"page": i + 1, "text": "", "method": "ocr", "needs_ocr": False, "error": str(e)})
    return out


PREVIEW_DPI = 110
PREVIEW_MAX_WIDTH = 1400


def render_page(path: Path, kind: str, page: int) -> bytes:
    """PNG preview of one page (PDF) or frame (image) for the review screen."""
    if kind == "pdf":
        with _open_pdf(path) as doc:
            if not 1 <= page <= doc.page_count:
                raise ExtractionError("no_such_page", f"page {page} does not exist")
            return doc.load_page(page - 1).get_pixmap(dpi=PREVIEW_DPI).tobytes("png")
    if kind == "image":
        if not 1 <= page <= _image_frames(path):
            raise ExtractionError("no_such_page", f"page {page} does not exist")
        with Image.open(path) as im:
            im.seek(page - 1)
            frame = ImageOps.exif_transpose(im.copy()).convert("RGB")
        frame.thumbnail((PREVIEW_MAX_WIDTH, PREVIEW_MAX_WIDTH * 2))
        buf = io.BytesIO()
        frame.save(buf, "PNG")
        return buf.getvalue()
    raise ExtractionError("unsupported", "no preview for spreadsheets")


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
