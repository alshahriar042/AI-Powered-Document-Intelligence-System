"""OCR for scanned pages and photos: light OpenCV cleanup -> Tesseract, with a mean word confidence (0-100).

Settings were chosen by measurement (eval/ocr_experiment.py, 76 ground-truth values on scanned/photo/PNG/TIFF files):
  previous pipeline (always OSD + Otsu + deskew, psm 3): 84.2%, one page read as empty
  Otsu, no deskew, psm 3: 94.7% · grayscale psm 3: 97.4% · grayscale psm 4: 97.4% · grayscale psm 6: 98.7%
The deskew step did most of the damage (spaces inside numbers, "S}" for "SI", a blank page). psm 4 vs 6 differs by a
single value, so psm 4 (better for column layouts) is kept. Orientation detection is ~3x slower, so it only runs when
the upright attempt reads badly.

Ruled tables (grid lines) are read cell by cell: whole-page OCR mixes the lines of multi-line cells with neighbouring
rows and drops cells next to borders. Each table row becomes one text line "cell | cell | cell", so a row (a person, a
ledger entry) stays together for extraction and search.
Known limit: a scanned white-on-dark header band with heavy streaks may not be read as a row (cells below are).
"""
import cv2
import numpy as np
import pytesseract
from PIL import Image

MIN_WIDTH = 1600  # upscale small images; Tesseract works best around 300 DPI
CONFIG = "--oem 1 --psm 4"
CELL_CONFIG = "--oem 1 --psm 6"
RETRY_BELOW_CONFIDENCE = 60.0
MIN_TEXT_CHARS = 20
MIN_RULED_LINES = 4  # this many long horizontal + vertical strokes means a ruled table / form
CELL_PAD = 4  # px trimmed inside each cell so leftover border pixels are not read


def _to_gray(img: Image.Image) -> np.ndarray:
    arr = np.array(img.convert("RGB"))
    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
    if gray.shape[1] < MIN_WIDTH:
        scale = MIN_WIDTH / gray.shape[1]
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    return gray


def _rotate_upright(gray: np.ndarray) -> np.ndarray | None:
    """Rotation fixed by Tesseract's orientation detection; None when it is upright or cannot tell."""
    try:
        osd = pytesseract.image_to_osd(gray, output_type=pytesseract.Output.DICT)
    except pytesseract.TesseractError:
        return None
    turns = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}
    code = turns.get(int(osd.get("rotate", 0)))
    return cv2.rotate(gray, code) if code is not None else None


def normalize_dark_bands(gray: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    White-on-dark areas (table header bands, banners) are inverted so they read like normal dark-on-white text.
    Returns the image and the mask of inverted areas (their outline replaces the border lost by inverting).
    """
    dark = cv2.blur(gray, (61, 61)) < 100
    if not dark.any():
        return gray, dark
    out = gray.copy()
    out[dark] = 255 - gray[dark]
    return out, dark


def _rule_masks(gray: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Masks of long horizontal and vertical strokes (table borders, underlines)."""
    _, ink = cv2.threshold(255 - gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    h, w = gray.shape
    horiz = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(40, w // 30), 1)))
    vert = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(40, h // 30))))
    return horiz, vert


def remove_rules(gray: np.ndarray) -> tuple[np.ndarray, bool]:
    """
    Erase table borders and underlines (long straight strokes) when the page has a ruled grid.
    Tesseract reads borders as junk ('|', ']', ';') and loses whole cells next to them: on a scanned staff table this
    recovered 192 words instead of 128. Pages without rules are returned unchanged.
    """
    horiz, vert = _rule_masks(gray)
    n_h = cv2.connectedComponents(horiz)[0] - 1
    n_v = cv2.connectedComponents(vert)[0] - 1
    if n_h + n_v < MIN_RULED_LINES or n_v == 0:
        return gray, False
    rules = cv2.dilate(horiz | vert, np.ones((3, 3), np.uint8))
    out = gray.copy()
    out[rules > 0] = 255
    return out, True


def table_cells(gray: np.ndarray, dark: np.ndarray | None = None) -> list[list[tuple[int, int, int, int]]]:
    """
    Cells of a ruled table as rows of (x, y, w, h), top to bottom, left to right. Empty when there is no grid.
    Cells are the enclosed regions between the rules; regions touching the image border are the page background.
    """
    horiz, vert = _rule_masks(gray)
    if cv2.connectedComponents(vert)[0] - 1 < 2 or cv2.connectedComponents(horiz)[0] - 1 < 2:
        return []
    grid = cv2.dilate(horiz | vert, np.ones((5, 5), np.uint8))
    if dark is not None and dark.any():  # an inverted header band lost its border: draw its outline back
        band = dark.astype(np.uint8) * 255
        grid |= cv2.morphologyEx(band, cv2.MORPH_GRADIENT, np.ones((7, 7), np.uint8))
    n, _, stats, _ = cv2.connectedComponentsWithStats((grid == 0).astype(np.uint8), connectivity=4)
    H, W = gray.shape
    boxes = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if x == 0 or y == 0 or x + w >= W or y + h >= H:  # page background around the table
            continue
        if w < 25 or h < 20 or area < 0.6 * w * h:  # slivers between double lines, letter holes
            continue
        boxes.append((int(x), int(y), int(w), int(h)))
    if not boxes:
        return []
    typical = float(np.median([b[3] for b in boxes]))
    boxes = [b for b in boxes if b[3] >= 0.35 * typical]  # thin slivers along double / thick rules
    boxes.sort(key=lambda b: (b[1], b[0]))
    rows: list[list[tuple[int, int, int, int]]] = []
    for b in boxes:
        centre = b[1] + b[3] / 2
        if rows and abs(centre - (rows[-1][0][1] + rows[-1][0][3] / 2)) < min(b[3], rows[-1][0][3]) / 2:
            rows[-1].append(b)
        else:
            rows.append([b])
    rows = [sorted(r, key=lambda b: b[0]) for r in rows]
    return rows if len(rows) >= 2 and max(len(r) for r in rows) >= 2 else []


def _with_header_band(rows: list[list[tuple[int, int, int, int]]], dark: np.ndarray) -> list[list[tuple[int, int, int, int]]]:
    """
    A dark header band right above the table is not an enclosed cell, so it is split with the first row's column
    boundaries and read as the header row (its column names label the cells below, e.g. in search results).
    """
    if not dark.any():
        return rows
    # the band's outline can make it one wide cell: split that cell with the columns of the row below
    if len(rows) >= 2 and len(rows[0]) == 1 and len(rows[1]) >= 2:
        bx, by, bw, bh = rows[0][0]
        band_px = dark[by: by + bh, bx: bx + bw]
        if band_px.size and band_px.mean() > 0.5 and bw >= 0.8 * (rows[1][-1][0] + rows[1][-1][2] - rows[1][0][0]):
            return [[(cx, by, cw, bh) for cx, _, cw, _ in rows[1]]] + rows[1:]
    first = rows[0]
    left, right = first[0][0], first[-1][0] + first[-1][2]
    top = min(b[1] for b in first)
    n, _, stats, _ = cv2.connectedComponentsWithStats(dark.astype(np.uint8))
    for i in range(1, n):
        x, y, w, h, _ = stats[i]
        if w < 0.6 * (right - left) or abs((y + h) - top) > 60:
            continue
        band_top, band_h = max(0, y - 12), h + 24
        if band_top + band_h > top:
            band_h = top - band_top
        if band_h < 20:
            continue
        return [[(bx, band_top, bw, band_h) for bx, _, bw, _ in first]] + rows
    return rows


def _read_words(gray: np.ndarray, config: str) -> tuple[list[str], list[float]]:
    data = pytesseract.image_to_data(gray, config=config, output_type=pytesseract.Output.DICT)
    words, confs = [], []
    for c, w in zip(data["conf"], data["text"]):
        if w.strip() and float(c) >= 0:
            words.append(w.strip())
            confs.append(float(c))
    return words, confs


def _read_table(gray: np.ndarray, rows: list[list[tuple[int, int, int, int]]]) -> tuple[str, list[float]]:
    lines, confs = [], []
    for row in rows:
        cells = []
        for x, y, w, h in row:
            crop = gray[y + CELL_PAD: y + h - CELL_PAD, x + CELL_PAD: x + w - CELL_PAD]
            if crop.size == 0:
                cells.append("")
                continue
            if (crop < 128).mean() < 0.003:  # blank cell
                cells.append("")
                continue
            crop = cv2.copyMakeBorder(crop, 12, 12, 12, 12, cv2.BORDER_CONSTANT, value=255)
            words, c = _read_words(crop, CELL_CONFIG)
            # border remnants come out as symbol-only tokens or U+FFFD: they are not cell content
            keep = [(w, k) for w, k in zip(words, c) if "�" not in w and any(ch.isalnum() for ch in w)]
            cells.append(" ".join(w for w, _ in keep))
            confs += [k for _, k in keep]
        if any(cells):
            lines.append(" | ".join(cells))
    return "\n".join(lines), confs


MIN_OUTSIDE_WORD_CONFIDENCE = 60  # specks and scan streaks around a table read as low-confidence junk


def _read_confident(gray: np.ndarray) -> tuple[str, list[float]]:
    words, confs = _read_words(gray, CONFIG)
    keep = [(w, c) for w, c in zip(words, confs) if c >= MIN_OUTSIDE_WORD_CONFIDENCE]
    return " ".join(w for w, _ in keep), [c for _, c in keep]


def _read(gray: np.ndarray) -> tuple[str, float]:
    words, confs = _read_words(gray, CONFIG)
    text = pytesseract.image_to_string(gray, config=CONFIG).strip()
    return text, round(sum(confs) / len(confs), 1) if confs else 0.0


def ocr_image(img: Image.Image) -> tuple[str, float]:
    gray, dark = normalize_dark_bands(cv2.medianBlur(_to_gray(img), 3))  # speckle removed, anti-aliasing kept
    rows = table_cells(gray, dark)
    if rows:
        rows = _with_header_band(rows, dark)
        # text above / below the table (titles, notes) is read normally; only confident words are kept
        y0 = min(b[1] for r in rows for b in r)
        y1 = max(b[1] + b[3] for r in rows for b in r)
        clean = remove_rules(gray)[0]
        parts, confs = [], []
        above, below = clean[: max(0, y0 - 8)], clean[y1 + 8:]
        if above.size and (above < 128).mean() > 0.001:
            words, c = _read_confident(above)
            parts.append(words); confs += c
        table_text, table_confs = _read_table(gray, rows)
        parts.append(table_text); confs += table_confs
        if below.size and (below < 128).mean() > 0.001:
            words, c = _read_confident(below)
            parts.append(words); confs += c
        text = "\n".join(p for p in parts if p)
        return text, round(sum(confs) / len(confs), 1) if confs else 0.0

    gray, _ = remove_rules(gray)
    text, conf = _read(gray)
    if conf < RETRY_BELOW_CONFIDENCE or len(text) < MIN_TEXT_CHARS:
        rotated = _rotate_upright(gray)
        if rotated is not None:
            t2, c2 = _read(rotated)
            if c2 > conf:
                return t2, c2
    return text, conf
