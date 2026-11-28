"""OCR for scanned pages and photos: OpenCV cleanup -> Tesseract, with a mean word confidence (0-100)."""
import cv2
import numpy as np
import pytesseract
from PIL import Image

MIN_WIDTH = 1600  # upscale small images; Tesseract works best around 300 DPI


def _to_gray(img: Image.Image) -> np.ndarray:
    arr = np.array(img.convert("RGB"))
    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
    if gray.shape[1] < MIN_WIDTH:
        scale = MIN_WIDTH / gray.shape[1]
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    return gray


def _rotate_upright(gray: np.ndarray) -> np.ndarray:
    """Fix 90/180/270 rotation using Tesseract's orientation detection (skipped when it cannot tell)."""
    try:
        osd = pytesseract.image_to_osd(gray, output_type=pytesseract.Output.DICT)
    except pytesseract.TesseractError:
        return gray
    turns = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}
    code = turns.get(int(osd.get("rotate", 0)))
    return cv2.rotate(gray, code) if code is not None else gray


def _deskew(binary: np.ndarray) -> np.ndarray:
    """Straighten small tilts (scanner skew) measured from the ink pixels."""
    ink = np.column_stack(np.where(binary < 128))
    if len(ink) < 100:
        return binary
    angle = cv2.minAreaRect(ink[:, ::-1].astype(np.float32))[-1]
    if angle > 45:
        angle -= 90
    if abs(angle) < 0.3 or abs(angle) > 15:
        return binary
    h, w = binary.shape
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
    return cv2.warpAffine(binary, m, (w, h), flags=cv2.INTER_CUBIC, borderValue=255)


def preprocess(img: Image.Image) -> np.ndarray:
    gray = _rotate_upright(_to_gray(img))
    gray = cv2.medianBlur(gray, 3)  # remove speckle noise
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return _deskew(binary)


def ocr_image(img: Image.Image) -> tuple[str, float]:
    clean = preprocess(img)
    data = pytesseract.image_to_data(clean, config="--oem 1 --psm 3", output_type=pytesseract.Output.DICT)
    confs = [float(c) for c, w in zip(data["conf"], data["text"]) if w.strip() and float(c) >= 0]
    text = pytesseract.image_to_string(clean, config="--oem 1 --psm 3").strip()
    return text, round(sum(confs) / len(confs), 1) if confs else 0.0
