from pathlib import Path

import fitz
import pandas as pd
import pytest
from PIL import Image

from app import extract
from app.extract import ExtractionError


def make_pdf(path: Path, pages: list[str]) -> Path:
    doc = fitz.open()
    for text in pages:
        page = doc.new_page()
        if text:
            page.insert_text((72, 72), text)
    doc.save(path)
    return path


def test_digital_pdf_multi_page(tmp_path):
    p = make_pdf(tmp_path / "a.pdf", ["Invoice No: INV-1 Total 100.00", "Invoice No: INV-2 Total 250.00"])
    pages = extract.extract_pdf(p, 1, 25)
    assert [x["page"] for x in pages] == [1, 2]
    assert "INV-2" in pages[1]["text"]
    assert not pages[0]["needs_ocr"]


def test_blank_page_goes_to_ocr_and_is_low_confidence(tmp_path):
    p = make_pdf(tmp_path / "b.pdf", ["Invoice No: INV-1 Total 100.00", ""])
    pages = extract.extract_pdf(p, 1, 2)
    assert pages[0]["method"] == "text"
    assert pages[1]["method"] == "ocr" and pages[1]["low_confidence"] is True


INVOICE_LINES = ["INVOICE", "Invoice No: INV-2041", "Date: 14/10/2026", "Supplier: Acme Trading Ltd", "Total: 1,250.00 BDT"]


def invoice_image(rotate=0, skew=0.0, noise=False) -> Image.Image:
    from PIL import ImageDraw, ImageFont
    img = Image.new("RGB", (1700, 1100), "white")
    d = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=48)
    for i, line in enumerate(INVOICE_LINES):
        d.text((120, 120 + i * 110), line, fill="black", font=font)
    if skew:
        img = img.rotate(skew, expand=True, fillcolor="white")
    if rotate:
        img = img.rotate(rotate, expand=True, fillcolor="white")
    if noise:
        import numpy as np
        arr = np.array(img)
        rng = np.random.default_rng(1)
        mask = rng.random(arr.shape[:2]) < 0.01
        arr[mask] = 0
        img = Image.fromarray(arr)
    return img


@pytest.mark.parametrize("kw", [{}, {"skew": 3}, {"noise": True}, {"rotate": 90}])
def test_ocr_recovers_invoice_text(tmp_path, kw):
    p = tmp_path / "scan.png"
    invoice_image(**kw).save(p)
    page = extract.extract_image(p)[0]
    assert "INV-2041" in page["text"]
    assert "1,250.00" in page["text"]
    assert page["ocr_confidence"] > 60


def ruled_table_image() -> Image.Image:
    from PIL import ImageDraw, ImageFont
    rows = [("Item", "Qty", "Amount"), ("Office chair", "2", "9,000.00"), ("Desk lamp", "3", "2,550.00"),
            ("Printer toner", "1", "3,800.00"), ("Total", "", "15,350.00")]
    img = Image.new("RGB", (1700, 900), "white")
    d = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=40)
    xs, y0, rh = [100, 700, 1000, 1600], 100, 120
    for r, cells in enumerate(rows):
        for c, text in enumerate(cells):
            d.text((xs[c] + 20, y0 + r * rh + 35), text, fill="black", font=font)
    for r in range(len(rows) + 1):
        d.line([(xs[0], y0 + r * rh), (xs[-1], y0 + r * rh)], fill="black", width=4)
    for x in xs:
        d.line([(x, y0), (x, y0 + len(rows) * rh)], fill="black", width=4)
    return img


def test_ruled_table_lines_are_removed_and_cells_read(tmp_path):
    from app import ocr
    import cv2
    gray = cv2.medianBlur(ocr._to_gray(ruled_table_image()), 3)
    _, removed = ocr.remove_rules(gray)
    assert removed
    p = tmp_path / "table.png"
    ruled_table_image().save(p)
    text = extract.extract_image(p)[0]["text"]
    lines = text.splitlines()
    # read cell by cell: every table row is one line with its cells kept together
    assert "Item | Qty | Amount" in lines
    assert "Office chair | 2 | 9,000.00" in lines
    assert "Printer toner | 1 | 3,800.00" in lines
    assert any(l.startswith("Total |") and l.endswith("15,350.00") for l in lines)


def test_plain_page_is_not_altered():
    from app import ocr
    import cv2
    gray = cv2.medianBlur(ocr._to_gray(invoice_image()), 3)
    out, removed = ocr.remove_rules(gray)
    assert not removed and out is gray


def test_scanned_pdf_is_ocrd(tmp_path):
    img_path = tmp_path / "scan.png"
    invoice_image(skew=2).save(img_path)
    doc = fitz.open()
    page = doc.new_page(width=1700 * 72 / 200, height=1100 * 72 / 200)
    page.insert_image(page.rect, filename=str(img_path))
    p = tmp_path / "scan.pdf"
    doc.save(p)
    res = extract.extract_pdf(p, 1, 1)[0]
    assert res["method"] == "ocr" and "INV-2041" in res["text"]


def test_page_batch_range(tmp_path):
    p = make_pdf(tmp_path / "c.pdf", [f"page {i} has enough text to count" for i in range(1, 8)])
    assert [x["page"] for x in extract.extract_pdf(p, 3, 5)] == [3, 4, 5]
    assert extract.inspect(p, "pdf") == {"pages": 7}


def test_corrupted_pdf(tmp_path):
    p = tmp_path / "bad.pdf"
    p.write_bytes(b"%PDF-1.7 garbage not a real pdf")
    with pytest.raises(ExtractionError) as e:
        extract.extract_pdf(p, 1, 1)
    assert e.value.code in ("corrupted", "empty")


def test_encrypted_pdf(tmp_path):
    doc = fitz.open()
    doc.new_page().insert_text((72, 72), "secret")
    p = tmp_path / "enc.pdf"
    doc.save(p, encryption=fitz.PDF_ENCRYPT_AES_256, user_pw="pw", owner_pw="pw")
    with pytest.raises(ExtractionError) as e:
        extract.inspect(p, "pdf")
    assert e.value.code == "encrypted"


def test_xlsx_multiple_sheets(tmp_path):
    p = tmp_path / "s.xlsx"
    with pd.ExcelWriter(p) as w:
        pd.DataFrame({"Invoice": ["INV-1"], "Total": ["100"]}).to_excel(w, sheet_name="Jan", index=False)
        pd.DataFrame({"Invoice": ["INV-2"], "Total": ["200"]}).to_excel(w, sheet_name="Feb", index=False)
    sheets = extract.extract_sheets(p, "xlsx")
    assert [s["sheet"] for s in sheets] == ["Jan", "Feb"]
    assert sheets[1]["rows"] == [{"Invoice": "INV-2", "Total": "200"}]


@pytest.mark.parametrize("sep", [",", ";", "\t"])
def test_csv_delimiters(tmp_path, sep):
    p = tmp_path / "s.csv"
    p.write_text(f"Invoice{sep}Total\nINV-1{sep}100\n", encoding="utf-8")
    rows = extract.extract_sheets(p, "csv")[0]["rows"]
    assert rows == [{"Invoice": "INV-1", "Total": "100"}]


def test_csv_cp1252_encoding(tmp_path):
    p = tmp_path / "s.csv"
    p.write_bytes("Supplier,Total\nCafé Ltd,100\n".encode("cp1252"))
    assert extract.extract_sheets(p, "csv")[0]["rows"][0]["Supplier"] == "Café Ltd"


def test_empty_csv(tmp_path):
    p = tmp_path / "e.csv"
    p.write_text("")
    with pytest.raises(ExtractionError) as e:
        extract.extract_sheets(p, "csv")
    assert e.value.code == "empty"


def test_multipage_tiff(tmp_path):
    p = tmp_path / "m.tiff"
    frames = [Image.new("RGB", (50, 50), "white") for _ in range(3)]
    frames[0].save(p, save_all=True, append_images=frames[1:])
    assert len(extract.extract_image(p)) == 3


def test_render_preview(tmp_path):
    p = make_pdf(tmp_path / "r.pdf", ["Invoice No: INV-1 Total 100.00", "second page with enough text"])
    png = extract.render_page(p, "pdf", 2)
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    with pytest.raises(ExtractionError):
        extract.render_page(p, "pdf", 3)


def test_corrupted_image(tmp_path):
    p = tmp_path / "x.png"
    p.write_bytes(b"\x89PNG\r\n\x1a\nbroken")
    with pytest.raises(ExtractionError):
        extract.extract_image(p)
