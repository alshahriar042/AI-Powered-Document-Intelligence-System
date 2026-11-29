"""Compare OCR settings on the dataset's scanned/photo files: how many ground-truth values appear verbatim in the OCR text.
Run inside the extractor container: python eval/ocr_experiment.py /dataset"""
import json
import sys
import time
from pathlib import Path

import cv2
import fitz
import numpy as np
import pytesseract
from PIL import Image

sys.path.insert(0, "/app")
from app import ocr  # noqa: E402

root = Path(sys.argv[1])
labels = json.loads((root / "labels.json").read_text())["files"]
KINDS = {"scanned_pdf", "photo_jpg", "png", "tiff"}


def images(path: Path, kind: str, dpi: int):
    if kind == "scanned_pdf":
        doc = fitz.open(path)
        for p in doc:
            pix = p.get_pixmap(dpi=dpi)
            yield Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    else:
        im = Image.open(path)
        for i in range(getattr(im, "n_frames", 1)):
            im.seek(i)
            yield im.copy()


def variants():
    def current(img):
        return ocr.ocr_image(img)[0]

    def otsu(img, psm):
        gray = cv2.medianBlur(ocr._to_gray(img), 3)
        _, gray = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        return pytesseract.image_to_string(gray, config=f"--oem 1 --psm {psm}")

    def gray(img, psm):
        return pytesseract.image_to_string(cv2.medianBlur(ocr._to_gray(img), 3), config=f"--oem 1 --psm {psm}")

    return {
        "app ocr_image()": current,
        "otsu, psm3": lambda i: otsu(i, 3),
        "otsu, psm6": lambda i: otsu(i, 6),
        "gray, psm3": lambda i: gray(i, 3),
        "gray, psm4": lambda i: gray(i, 4),
        "gray, psm6": lambda i: gray(i, 6),
    }


fields = ["invoice_number", "supplier_name", "total", "subtotal"]
for name, fn in variants().items():
    hit = n = 0
    empty = 0
    t0 = time.time()
    for fname, lab in labels.items():
        if lab["kind"] not in KINDS:
            continue
        text = "\n".join(fn(img) for img in images(root / "files" / fname, lab["kind"], 300))
        if len(text.strip()) < 20:
            empty += 1
        flat = text.replace(",", "")
        for t in lab["invoices"]:
            for f in fields:
                v = t[f]
                if v is None:
                    continue
                n += 1
                hit += (v.replace(",", "") if f in ("total", "subtotal") else v) in flat
    print(f"{name:22} verbatim {hit}/{n} = {hit / n:.1%}  empty pages {empty}  {time.time() - t0:.0f}s")
