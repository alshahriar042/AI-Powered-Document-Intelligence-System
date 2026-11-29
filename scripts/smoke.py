"""End-to-end smoke test against the running stack: upload real files, wait, check results.
Usage: python scripts/smoke.py   (needs: pip install pymupdf openpyxl requests)"""
import io
import sys
import time
import uuid

import fitz
import openpyxl
import requests

from common import session

API = "http://localhost:3001/api"
http = session()
tag = uuid.uuid4().hex[:6]  # unique content so reruns are not duplicates


def pdf(pages):
    doc = fitz.open()
    for t in pages:
        p = doc.new_page()
        if t:
            p.insert_text((72, 72), t)
    return doc.tobytes()


def xlsx():
    wb = openpyxl.Workbook()
    wb.active.title = "Jan"
    wb.active.append(["Invoice", "Total"]); wb.active.append([f"INV-{tag}-1", 100])
    s = wb.create_sheet("Feb"); s.append(["Invoice", "Total"]); s.append([f"INV-{tag}-2", 200])
    b = io.BytesIO(); wb.save(b); return b.getvalue()


def scan_png():
    from PIL import Image, ImageDraw, ImageFont
    img = Image.new("RGB", (1700, 900), "white")
    d = ImageDraw.Draw(img)
    for i, line in enumerate(["INVOICE", f"Invoice No: SCAN-{tag}", "Total: 980.00 BDT"]):
        d.text((120, 120 + i * 110), line, fill="black", font=ImageFont.load_default(size=48))
    b = io.BytesIO(); img.rotate(2, expand=True, fillcolor="white").save(b, "PNG"); return b.getvalue()


big = pdf([f"Invoice No: INV-{tag}-{i} Total {i}00.00" for i in range(1, 61)] + [""])  # 61 pages -> 3 batches
files = {
    "digital.pdf": pdf([f"Invoice No: INV-{tag} Supplier ACME Total 150.00"]),
    "big.pdf": big,
    "ledger.xlsx": xlsx(),
    "scan.png": scan_png(),
    "ledger.csv": f"Invoice;Total\nINV-{tag};150\n".encode(),
    "corrupted.pdf": b"%PDF-1.7 this is not really a pdf " + tag.encode(),
    "fake.pdf": b"MZ not a pdf at all",
}
r = http.post(f"{API}/documents", files=[("files", (n, c)) for n, c in files.items()]).json()["results"]
dup = http.post(f"{API}/documents", files=[("files", ("again.pdf", files["digital.pdf"]))]).json()["results"][0]

ids = {x["file"]: x.get("documentId") for x in r}
print("upload:", {x["file"]: x["status"] for x in r}, "| re-upload:", dup["status"])

expect = {"digital.pdf": "completed", "big.pdf": "completed", "ledger.xlsx": "completed", "scan.png": "completed",
          "ledger.csv": "completed", "corrupted.pdf": "failed"}
ok = dup["status"] == "duplicate" and next(x for x in r if x["file"] == "fake.pdf")["status"] == "rejected"
deadline = time.time() + 900  # big.pdf = 60 LLM calls, throttled to GEMINI_RPM
for name, want in expect.items():
    while True:
        d = http.get(f"{API}/documents/{ids[name]}").json()
        if d["status"] in ("completed", "needs_review", "failed") or time.time() > deadline:
            break
        time.sleep(1)
    done = [e for e in d["events"] if e["status"] != "started"]
    print(f"{name:14} {d['status']:12} pages={d['pageCount']} {d.get('errorCode') or ''} | "
          + " | ".join(f"{e['stage']}: {e['message']} ({e['durationMs']} ms)" for e in done[-2:]))
    # these test files are not full invoices, so AI extraction may send them to review: both mean "processed"
    ok &= d["status"] == want or (want == "completed" and d["status"] == "needs_review")

sheets = http.get(f"{API}/documents/{ids['ledger.xlsx']}/pages").json()
ok &= [s["sheetName"] for s in sheets] == ["Feb", "Jan"]
scan = http.get(f"{API}/documents/{ids['scan.png']}/pages").json()[0]
print(f"scan OCR: confidence={scan['ocrConfidence']} found_number={f'SCAN-{tag}' in scan['text']}")
ok &= f"SCAN-{tag}" in scan["text"]
print("RESULT:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
