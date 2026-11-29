"""OCR for scanned pages and photos: light OpenCV cleanup -> Tesseract, with a mean word confidence (0-100).

Settings were chosen by measurement (eval/ocr_experiment.py, 76 ground-truth values on scanned/photo/PNG/TIFF files):
  previous pipeline (always OSD + Otsu + deskew, psm 3): 84.2%, one page read as empty
  Otsu, no deskew, psm 3: 94.7% · grayscale psm 3: 97.4% · grayscale psm 4: 97.4% · grayscale psm 6: 98.7%
The deskew step did most of the damage (spaces inside numbers, "S}" for "SI", a blank page). psm 4 vs 6 differs by a
single value, so psm 4 (better for column layouts) is kept. Orientation detection is ~3x slower, so it only runs when
the upright attempt reads badly.
"""
import cv2
import numpy as np
import pytesseract
from PIL import Image

MIN_WIDTH = 1600  # upscale small images; Tesseract works best around 300 DPI
CONFIG = "--oem 1 --psm 4"
RETRY_BELOW_CONFIDENCE = 60.0
MIN_TEXT_CHARS = 20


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


MIN_RULED_LINES = 4  # this many long horizontal + vertical strokes means a ruled table / form


def remove_rules(gray: np.ndarray) -> tuple[np.ndarray, bool]:
    """
    Erase table borders and underlines (long straight strokes) when the page has a ruled grid.
    Tesseract reads borders as junk ('|', ']', ';') and loses whole cells next to them: on a scanned staff table this
    recovered 192 words instead of 128. Pages without rules are returned unchanged.
    """
    _, ink = cv2.threshold(255 - gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    h, w = gray.shape
    horiz = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(40, w // 30), 1)))
    vert = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(40, h // 30))))
    n_h = cv2.connectedComponents(horiz)[0] - 1
    n_v = cv2.connectedComponents(vert)[0] - 1
    if n_h + n_v < MIN_RULED_LINES or n_v == 0:
        return gray, False
    rules = cv2.dilate(horiz | vert, np.ones((3, 3), np.uint8))
    out = gray.copy()
    out[rules > 0] = 255
    return out, True


def _read(gray: np.ndarray) -> tuple[str, float]:
    data = pytesseract.image_to_data(gray, config=CONFIG, output_type=pytesseract.Output.DICT)
    confs = [float(c) for c, w in zip(data["conf"], data["text"]) if w.strip() and float(c) >= 0]
    text = pytesseract.image_to_string(gray, config=CONFIG).strip()
    return text, round(sum(confs) / len(confs), 1) if confs else 0.0


def ocr_image(img: Image.Image) -> tuple[str, float]:
    gray = cv2.medianBlur(_to_gray(img), 3)  # remove speckle noise, keep anti-aliasing
    gray, _ = remove_rules(gray)
    text, conf = _read(gray)
    if conf < RETRY_BELOW_CONFIDENCE or len(text) < MIN_TEXT_CHARS:
        rotated = _rotate_upright(gray)
        if rotated is not None:
            t2, c2 = _read(rotated)
            if c2 > conf:
                return t2, c2
    return text, conf
