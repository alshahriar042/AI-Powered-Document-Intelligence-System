"""End-to-end AI extraction check with the real LLM: known invoices in, compare extracted fields.
Usage: python scripts/smoke_extract.py"""
import io
import sys
import time
import uuid

import fitz
import openpyxl
import requests

from common import session
from PIL import Image, ImageDraw, ImageFont

API = "http://localhost:3001/api"
http = session()
tag = uuid.uuid4().hex[:5].upper()

INVOICES = [
    dict(no=f"INV-{tag}-01", date="14/10/2026", iso="2026-10-14", supplier="ACME Trading Ltd", customer="Northwind Foods",
         items=[("Office chair", 2, 4500.00), ("Desk lamp", 3, 850.00)], vat=0.15, cur="Tk"),
    dict(no=f"INV-{tag}-02", date="02 Nov 2026", iso="2026-11-02", supplier="Bengal Paper Mills", customer="Northwind Foods",
         items=[("A4 paper ream", 40, 420.00)], vat=0.05, cur="Tk"),
    # no customer on purpose: must come back null, not invented
    dict(no=f"INV-{tag}-03", date="2026-11-20", iso="2026-11-20", supplier="Dhaka Logistics", customer=None,
         items=[("Delivery charge", 1, 1200.00)], vat=0.0, cur="Tk"),
]


def lines(inv):
    sub = sum(q * p for _, q, p in inv["items"])
    tax = round(sub * inv["vat"], 2)
    out = [inv["supplier"], "TAX INVOICE", f"Invoice No: {inv['no']}", f"Date: {inv['date']}"]
    if inv["customer"]:
        out.append(f"Bill To: {inv['customer']}")
    out.append("Description   Qty   Unit Price   Amount")
    out += [f"{d}   {q}   {p:,.2f}   {q * p:,.2f}" for d, q, p in inv["items"]]
    out += [f"Subtotal: {sub:,.2f}", f"VAT: {tax:,.2f}", f"Total: {inv['cur']} {sub + tax:,.2f}"]
    return out, sub, tax


def multi_invoice_pdf():
    doc = fitz.open()
    for inv in INVOICES[:2]:
        page = doc.new_page()
        for i, line in enumerate(lines(inv)[0]):
            page.insert_text((60, 70 + i * 20), line, fontsize=11)
    return doc.tobytes()


def scanned_png(inv):
    img = Image.new("RGB", (1700, 1300), "white")
    d = ImageDraw.Draw(img)
    for i, line in enumerate(lines(inv)[0]):
        d.text((100, 80 + i * 75), line, fill="black", font=ImageFont.load_default(size=40))
    b = io.BytesIO()
    img.rotate(1.5, expand=True, fillcolor="white").save(b, "PNG")
    return b.getvalue()


def ledger_xlsx():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Ledger"
    ws.append(["Invoice No", "Date", "Supplier", "Subtotal", "VAT", "Total", "Currency"])
    for inv in INVOICES:
        _, sub, tax = lines(inv)
        ws.append([inv["no"], inv["iso"], inv["supplier"], sub, tax, sub + tax, "BDT"])
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


files = {"batch.pdf": multi_invoice_pdf(), "scan.png": scanned_png(INVOICES[2]), "ledger.xlsx": ledger_xlsx()}
res = http.post(f"{API}/documents", files=[("files", (n, c)) for n, c in files.items()]).json()["results"]
ids = {r["file"]: r["documentId"] for r in res}

ok = True
expected = {inv["no"]: inv for inv in INVOICES}
for name, doc_id in ids.items():
    t0 = time.time()
    while True:
        d = http.get(f"{API}/documents/{doc_id}").json()
        if d["status"] in ("completed", "needs_review", "failed") or time.time() - t0 > 180:
            break
        time.sleep(2)
    msg = [e["message"] for e in d["events"] if e["stage"] == "ai_extract" and e["status"] != "started"]
    print(f"\n{name}: {d['status']} ({time.time() - t0:.1f}s) {msg[-1] if msg else d.get('errorMessage')}")
    found = http.get(f"{API}/documents/{doc_id}/invoices").json()
    want_count = {"batch.pdf": 2, "scan.png": 1, "ledger.xlsx": 3}[name]
    if d["status"] == "failed" or len(found) != want_count:
        print(f"  expected {want_count} invoice(s), got {len(found)}")
        ok = False
    for inv in found:
        # the scan holds INVOICES[2]; compare to it directly so an OCR misread of the number shows up as one wrong field
        exp = INVOICES[2] if name == "scan.png" else expected.get(inv["invoiceNumber"])
        _, sub, tax = lines(exp) if exp else (None, None, None)
        checks = {
            "number": exp is not None and inv["invoiceNumber"] == exp["no"],
            "date": exp and (inv["invoiceDate"] or "")[:10] == exp["iso"],
            "supplier": exp and inv["supplier"] == exp["supplier"],
            # the ledger has no customer column, so null is the correct answer there
            "customer": exp and inv["customer"] == (None if name == "ledger.xlsx" else exp["customer"]),
            "subtotal": exp and float(inv["subtotal"] or -1) == round(sub, 2),
            "tax": exp and float(inv["tax"] or -1) == round(tax, 2),
            "total": exp and float(inv["total"] or -1) == round(sub + tax, 2),
            "currency": inv["currency"] == "BDT",
            "lines": name == "ledger.xlsx" or (exp and len(inv["lineItems"]) == len(exp["items"])),
        }
        bad = [k for k, v in checks.items() if not v]
        ok &= not bad
        issues = [i["rule"] + ":" + str(i["field"]) for i in inv["issues"]]
        print(f"  {inv['invoiceNumber']} pages {inv['pageFrom']}-{inv['pageTo']} total={inv['total']} "
              f"status={inv['status']} {'OK' if not bad else 'WRONG ' + str(bad)} {issues or ''}")

print("\nRESULT:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
