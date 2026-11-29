"""Generate a labeled evaluation dataset: invoices with known ground truth in every supported format.

Usage: python eval/generate.py [--out eval/dataset] [--seed 42]
Writes the files plus labels.json (expected invoices per file, and the validation issues each must trigger).
Deterministic for a given seed, so results are reproducible.
"""
import argparse
import io
import json
import random
import shutil
from dataclasses import asdict, dataclass, field
from datetime import date, timedelta
from pathlib import Path

import fitz  # PyMuPDF
import openpyxl
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SUPPLIERS = ["ACME Trading Ltd", "Bengal Paper Mills", "Dhaka Logistics", "Meghna Office Supplies", "Padma Electronics",
             "Sylhet Tea Traders", "Jamuna Printing House", "Karnaphuli Steel Works", "Rupsha Food Products", "Teesta Textiles"]
CUSTOMERS = ["Northwind Foods", "Contoso Bangladesh", "Fabrikam Garments", "Tailspin Toys BD", None]
ITEMS = [("Office chair", 4500), ("Desk lamp", 850), ("A4 paper ream", 420), ("Printer toner", 3800), ("Delivery charge", 1200),
         ("Network cable 10m", 650), ("Laptop stand", 2200), ("Whiteboard marker box", 380), ("Consulting hour", 2500),
         ("Tea leaves 1kg", 900), ("Cotton fabric (m)", 310), ("Steel rod 12mm", 1150)]
CURRENCIES = [("BDT", "Tk"), ("BDT", "BDT"), ("USD", "USD"), ("EUR", "EUR")]
NUMBER_LABELS = ["Invoice No:", "Invoice #", "Invoice Number:", "Bill No:"]


@dataclass
class Truth:
    invoice_number: str | None
    invoice_date: str | None
    supplier_name: str | None
    customer_name: str | None
    subtotal: str | None
    tax: str | None
    total: str | None
    currency: str | None
    line_items: list[dict]
    expected_issues: list[str] = field(default_factory=list)  # rules this invoice must trigger


def fmt_date(d: date, style: int) -> str:
    return [d.strftime("%d/%m/%Y"), d.strftime("%d %b %Y"), d.isoformat(), d.strftime("%B %d, %Y")][style]


def make_invoice(rng: random.Random, n: int) -> tuple[Truth, list[str]]:
    supplier = rng.choice(SUPPLIERS)
    customer = rng.choice(CUSTOMERS)
    # day 13-28: day/month order is never ambiguous, so ground truth is exact
    d = date(2026, rng.randint(1, 11), rng.randint(13, 28))
    code, symbol = rng.choice(CURRENCIES)
    items = [(name, rng.randint(1, 12), price) for name, price in rng.sample(ITEMS, rng.randint(1, 4))]
    sub = sum(q * p for _, q, p in items)
    rate = rng.choice([0, 0.05, 0.075, 0.15])
    tax = round(sub * rate, 2)
    number = f"{rng.choice(['INV', 'BL', 'SI'])}-{2026}{n:04d}"

    lines = [supplier, "TAX INVOICE", f"{rng.choice(NUMBER_LABELS)} {number}", f"Date: {fmt_date(d, rng.randint(0, 3))}"]
    if customer:
        lines.append(f"Bill To: {customer}")
    lines.append("Description          Qty    Unit Price      Amount")
    lines += [f"{name:<20} {q:>3}  {p:>12,.2f}  {q * p:>12,.2f}" for name, q, p in items]
    lines += [f"Subtotal: {sub:,.2f}", f"VAT ({rate * 100:g}%): {tax:,.2f}", f"Total: {symbol} {sub + tax:,.2f}"]
    truth = Truth(number, d.isoformat(), supplier, customer, f"{sub:.2f}", f"{tax:.2f}", f"{sub + tax:.2f}", code,
                  [{"description": name, "quantity": str(q), "unit_price": f"{p:.2f}", "amount": f"{q * p:.2f}"} for name, q, p in items])
    return truth, lines


SHOPS = ["Agora Superstore", "Shwapno Mart", "Daily Fresh Grocery", "Café Aroma", "City Pharmacy"]
SHOP_ITEMS = [("Rice 5kg", 480), ("Cooking oil 1L", 190), ("Milk 1L", 95), ("Bread", 60), ("Coffee latte", 220),
              ("Paracetamol strip", 25), ("Eggs (12)", 150), ("Sugar 1kg", 135)]


def make_receipt(rng: random.Random, n: int, with_number: bool) -> tuple[Truth, list[str]]:
    shop = rng.choice(SHOPS)
    d = date(2026, rng.randint(1, 11), rng.randint(13, 28))
    items = [(name, rng.randint(1, 4), price) for name, price in rng.sample(SHOP_ITEMS, rng.randint(2, 4))]
    sub = sum(q * p for _, q, p in items)
    tax = round(sub * 0.05, 2)
    number = f"R{n:05d}" if with_number else None
    lines = [shop, "CASH RECEIPT"] + ([f"Receipt No: {number}"] if number else []) + [f"Date: {fmt_date(d, rng.randint(0, 3))}"]
    lines += [f"{name:<20} x{q}  {q * p:>10,.2f}" for name, q, p in items]
    lines += [f"Subtotal: {sub:,.2f}", f"VAT 5%: {tax:,.2f}", f"TOTAL PAID: Tk {sub + tax:,.2f}", "Thank you for shopping!"]
    t = Truth(number, d.isoformat(), shop, None, f"{sub:.2f}", f"{tax:.2f}", f"{sub + tax:.2f}", "BDT",
              [{"description": name, "quantity": str(q), "unit_price": f"{p:.2f}", "amount": f"{q * p:.2f}"} for name, q, p in items])
    return t, lines


# Documents that are NOT invoices or receipts (all content fictional). The marker phrase is used to test search.
NON_INVOICE = {
    "letter_office_relocation.pdf": ["Meghna Office Supplies", "Dhaka, 18 November 2026", "", "Dear Partner,",
        "We are pleased to inform you that our head office will relocate to Gulshan Avenue",
        "from the first week of January. The warehouse in Tejgaon remains unchanged.",
        "Please update our address in your records. Marker: KINGFISHER-RELOCATION.", "", "Sincerely,", "Operations Team"],
    "meeting_minutes.png": ["Minutes of the quarterly planning meeting", "Date: 21 October 2026",
        "Attendees: Finance, Procurement, IT", "1. Budget review for the new ERP rollout",
        "2. Vendor onboarding checklist approved", "3. Next meeting in January", "Marker: OSPREY-MINUTES"],
    "staff_directory.pdf": ["Staff directory (sample data)", "Name            Department     Extension",
        "Arif Rahman     Finance        201", "Nusrat Jahan    HR             202", "Tanvir Ahmed    IT             203",
        "Sadia Islam     Procurement    204", "Marker: HERON-DIRECTORY"],
}


# ---------- renderers ----------

def digital_pdf(pages: list[list[str]]) -> bytes:
    doc = fitz.open()
    for lines in pages:
        page = doc.new_page()
        for i, line in enumerate(lines):
            page.insert_text((56, 72 + i * 18), line, fontname="cour", fontsize=10)
    return doc.tobytes()


def page_image(lines: list[str], rng: random.Random, quality: str) -> Image.Image:
    img = Image.new("RGB", (1700, 2200), "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=34)
    for i, line in enumerate(lines):
        draw.text((110, 140 + i * 62), line, fill="black", font=font)
    if quality in ("scan", "photo"):
        img = img.rotate(rng.uniform(-2.5, 2.5), expand=True, fillcolor="white")
    if quality == "photo":
        img = img.filter(ImageFilter.GaussianBlur(radius=rng.uniform(0.6, 1.2)))
        img = Image.eval(img, lambda v: int(v * 0.92 + 12))  # lower contrast, grey paper
    if quality in ("scan", "photo"):
        px = img.load()
        for _ in range(4000):  # speckle noise
            x, y = rng.randrange(img.width), rng.randrange(img.height)
            px[x, y] = (0, 0, 0)
    return img


def scanned_pdf(pages: list[Image.Image]) -> bytes:
    doc = fitz.open()
    for img in pages:
        buf = io.BytesIO()
        img.convert("L").save(buf, "JPEG", quality=70)
        page = doc.new_page(width=img.width * 72 / 200, height=img.height * 72 / 200)
        page.insert_image(page.rect, stream=buf.getvalue())
    return doc.tobytes()


def to_bytes(img: Image.Image, fmt: str, **kw) -> bytes:
    buf = io.BytesIO()
    img.save(buf, fmt, **kw)
    return buf.getvalue()


def ledger(rows: list[Truth], sheets: int, rng: random.Random) -> bytes:
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    chunks = [rows[i::sheets] for i in range(sheets)]
    for s, chunk in enumerate(chunks):
        ws = wb.create_sheet(f"Ledger{s + 1}")
        ws.append(["Invoice No", "Date", "Supplier", "Customer", "Subtotal", "VAT", "Total", "Currency"])
        for t in chunk:
            ws.append([t.invoice_number, date.fromisoformat(t.invoice_date), t.supplier_name, t.customer_name,
                       float(t.subtotal), float(t.tax), float(t.total), t.currency])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def csv_ledger(rows: list[Truth], sep: str) -> bytes:
    out = [sep.join(["Invoice No", "Date", "Supplier", "Total", "VAT", "Currency"])]
    out += [sep.join([t.invoice_number, t.invoice_date, t.supplier_name, t.total, t.tax, t.currency]) for t in rows]
    return ("\n".join(out) + "\n").encode("utf-8")


def ledger_truth(t: Truth, has_customer: bool, has_subtotal: bool) -> dict:
    d = asdict(t)
    d["line_items"] = []  # ledgers carry header fields only
    if not has_customer:
        d["customer_name"] = None
    if not has_subtotal:
        d["subtotal"] = None
    d["expected_issues"] = []
    return d


# ---------- dataset ----------

def build(out: Path, seed: int):
    rng = random.Random(seed)
    if out.exists():
        shutil.rmtree(out)
    files_dir = out / "files"
    files_dir.mkdir(parents=True)
    labels: dict[str, dict] = {}
    n = 0

    def new():
        nonlocal n
        n += 1
        return make_invoice(rng, n)

    def save(name: str, data: bytes, kind: str, invoices: list[dict], expect_failure: str | None = None, doc_type: str = "invoice"):
        (files_dir / name).write_bytes(data)
        labels[name] = {"kind": kind, "doc_type": None if expect_failure else doc_type, "invoices": invoices,
                        "expect_failure": expect_failure}

    ledger_rows: list[Truth] = []
    digital_lines: list[list[str]] = []

    for i in range(12):  # digital PDFs, one invoice each
        t, lines = new()
        save(f"digital_{i + 1:02d}.pdf", digital_pdf([lines]), "digital_pdf", [asdict(t)])
        ledger_rows.append(t)
        digital_lines.append(lines)

    for i in range(8):  # scanned PDFs
        t, lines = new()
        save(f"scanned_{i + 1:02d}.pdf", scanned_pdf([page_image(lines, rng, "scan")]), "scanned_pdf", [asdict(t)])
        ledger_rows.append(t)

    for i in range(5):  # phone-photo JPGs
        t, lines = new()
        save(f"photo_{i + 1:02d}.jpg", to_bytes(page_image(lines, rng, "photo"), "JPEG", quality=60), "photo_jpg", [asdict(t)])

    for i in range(4):  # clean PNG exports
        t, lines = new()
        save(f"image_{i + 1:02d}.png", to_bytes(page_image(lines, rng, "clean"), "PNG"), "png", [asdict(t)])

    # multi-page TIFF: two invoices, one per frame
    tiff_truths, frames = [], []
    for _ in range(2):
        t, lines = new()
        tiff_truths.append(asdict(t))
        frames.append(page_image(lines, rng, "scan").convert("L"))
    save("scan_batch.tiff", to_bytes(frames[0], "TIFF", save_all=True, append_images=frames[1:], compression="tiff_lzw"),
         "tiff", tiff_truths)

    # one long PDF with many invoices back to back (some span two pages)
    big_pages, big_truths = [], []
    for _ in range(20):
        t, lines = new()
        big_truths.append(asdict(t))
        if rng.random() < 0.25:  # split across two pages; second page has no invoice number
            cut = len(lines) - 3
            big_pages += [lines[:cut], ["(continued)"] + lines[cut:]]
        else:
            big_pages.append(lines)
    save("batch_20_invoices.pdf", digital_pdf(big_pages), "multi_invoice_pdf", big_truths)

    # broken invoices: validation must flag them
    for i in range(4):
        t, lines = new()
        wrong = float(t.total) + rng.choice([10, 100, 0.9, -50])
        lines[-1] = lines[-1].rsplit(" ", 1)[0] + f" {wrong:,.2f}"
        t.total = f"{wrong:.2f}"
        t.expected_issues = ["total_mismatch"]
        save(f"broken_total_{i + 1}.pdf", digital_pdf([lines]), "broken", [asdict(t)])
    for i in range(2):
        t, lines = new()
        lines = [l for l in lines if not any(l.startswith(lbl) for lbl in NUMBER_LABELS)]
        t.invoice_number = None
        t.expected_issues = ["required_field"]
        save(f"broken_no_number_{i + 1}.pdf", digital_pdf([lines]), "broken", [asdict(t)])

    # duplicates: the same invoice re-sent as a different file
    for i in range(2):
        dup = dict(labels[f"digital_{i + 1:02d}.pdf"]["invoices"][0], expected_issues=["duplicate_invoice"])
        save(f"duplicate_{i + 1}.pdf", digital_pdf([digital_lines[i] + ["Re-sent copy"]]), "duplicate", [dup])

    # ledgers for cross-verification: row 4 (digital_04) has a different total, both sides must be flagged
    rows = ledger_rows[:]
    xlsx_truth = [ledger_truth(t, True, True) for t in rows]
    rows[3] = Truth(**{**asdict(rows[3]), "total": f"{float(rows[3].total) + 500:.2f}"})
    xlsx_truth[3]["total"] = rows[3].total
    xlsx_truth[3]["expected_issues"] = ["cross_verification_mismatch"]
    labels["digital_04.pdf"]["invoices"][0]["expected_issues"] = ["cross_verification_mismatch"]
    save("ledger.xlsx", ledger(rows, sheets=2, rng=rng), "xlsx", xlsx_truth)

    csv_rows = [new()[0] for _ in range(5)]
    save("ledger_semicolon.csv", csv_ledger(csv_rows, ";"), "csv",
         [dict(ledger_truth(t, False, False), expected_issues=["missing_in_other_source"]) for t in csv_rows])

    # receipts: two digital, two phone photos; half have no receipt number (valid for receipts)
    for i in range(4):
        n += 1
        t, lines = make_receipt(rng, n, with_number=i % 2 == 0)
        if i < 2:
            save(f"receipt_{i + 1}.pdf", digital_pdf([lines]), "receipt", [asdict(t)], doc_type="receipt")
        else:
            save(f"receipt_photo_{i - 1}.jpg", to_bytes(page_image(lines, rng, "photo"), "JPEG", quality=60), "receipt",
                 [asdict(t)], doc_type="receipt")

    # documents with no invoice or receipt: must produce no records and stay searchable
    for name, lines in NON_INVOICE.items():
        data = to_bytes(page_image(lines, rng, "clean"), "PNG") if name.endswith(".png") else digital_pdf([lines])
        save(name, data, "non_invoice", [], doc_type="other")

    # unreadable files: must fail cleanly, not crash
    save("corrupted.pdf", b"%PDF-1.7\n" + bytes(rng.randrange(256) for _ in range(2000)), "corrupted", [], expect_failure="corrupted")
    save("empty.csv", b"", "corrupted", [], expect_failure="rejected")

    (out / "labels.json").write_text(json.dumps({"seed": seed, "files": labels}, indent=2), encoding="utf-8")
    total = sum(len(v["invoices"]) for v in labels.values())
    print(f"wrote {len(labels)} files, {total} labeled invoices -> {out}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(Path(__file__).parent / "dataset"))
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()
    build(Path(a.out), a.seed)
